"""Loading the engine's models, and the settings it starts with, without Gradio.

This was in the page's "Initialize" button (``ui/gradio/events/generation/service_init.py``) and its form
(``ui/gradio/interfaces/generation_defaults.py``); the page, when it is used, calls these functions.
"""
import os
import sys
from typing import Any

from loguru import logger

from acestep.gpu_config import GPUConfig, get_global_gpu_config, is_lm_model_size_allowed, resolve_lm_backend

# The folder that holds "checkpoints": this file is in acestep/studio_api/.
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def quantization_method(
    *,
    quantization_enabled: bool,
    device: str,
) -> str | None:
    """Return the DiT quantization mode for this card, or None."""
    quant_value = "int8_weight_only" if quantization_enabled else None
    if not quantization_enabled or device not in {"auto", "cuda"}:
        return quant_value

    try:
        import torch
    except ImportError:
        return quant_value

    try:
        if torch.cuda.is_available():
            major, _ = torch.cuda.get_device_capability(0)
            if major < 7:
                logger.info(
                    "Pre-Ampere CUDA detected: using w8a8_dynamic quantization for stability"
                )
                return "w8a8_dynamic"
    except Exception:
        return quant_value
    return quant_value


def load_models(
    dit_handler, llm_handler, gpu_config: GPUConfig, *, config_path, device, init_llm, lm_model_path, backend,
    use_flash_attention, offload_to_cpu, offload_dit_to_cpu, compile_model, quantization, mlx_dit=True, vae_checkpoint=None,
    keep_dit=False,
) -> tuple[str, bool]:
    """Load the DiT, then the language model when ``init_llm``; the status of both, and whether the DiT can generate.

    ``keep_dit``: the DiT in place is left as it is."""
    quant_value = quantization_method(quantization_enabled=quantization, device=device)
    if sys.platform == "darwin":
        if compile_model:
            logger.info("macOS detected: torch.compile not supported; compilation will use mx.compile via MLX.")
        if quantization:
            logger.info("macOS detected: disabling INT8 quantization (torchao incompatible with MPS)")
            quant_value = None

    if init_llm:
        # Not written on the handler unless it is loaded: "auto" would replace the device it had found ("cuda"), which
        # it finds again itself in initialize().
        lm_device = device
        if not gpu_config.available_lm_models:
            logger.warning(
                f"⚠️ GPU tier {gpu_config.tier} ({gpu_config.gpu_memory_gb:.1f}GB) does not support LM on GPU. "
                "Falling back to CPU for LM initialization."
            )
            lm_device = "cpu"
        elif lm_model_path and not is_lm_model_size_allowed(lm_model_path, gpu_config.available_lm_models):
            logger.warning(
                f"⚠️ LM model {lm_model_path} is not in the recommended list for tier {gpu_config.tier} "
                f"(recommended: {gpu_config.available_lm_models}). Proceeding with user selection — "
                f"this may cause high VRAM usage or OOM."
            )
        resolved_backend = resolve_lm_backend(backend, gpu_config)
        if resolved_backend != backend:
            backend = resolved_backend
            logger.warning(
                f"⚠️ Requested LM backend is not supported for tier {gpu_config.tier} "
                f"on this hardware, falling back to {backend}"
            )

    # The project's folder, not its "checkpoints" one: initialize_service adds that name itself.
    status, enable = (f"✅ DiT kept: {config_path}", True) if keep_dit else dit_handler.initialize_service(
        PROJECT_ROOT, config_path, device,
        use_flash_attention=use_flash_attention, compile_model=compile_model,
        offload_to_cpu=offload_to_cpu, offload_dit_to_cpu=offload_dit_to_cpu,
        quantization=quant_value, use_mlx_dit=mlx_dit,
        vae_checkpoint=vae_checkpoint,
    )
    if init_llm:
        lm_status, _ = llm_handler.initialize(
            checkpoint_dir=os.path.join(PROJECT_ROOT, "checkpoints"),
            lm_model_path=lm_model_path,
            backend=backend,
            device=lm_device,
            offload_to_cpu=offload_to_cpu,
            dtype=None,
        )
        status += f"\n{lm_status}"
    return status, enable


def card_limits(llm_handler, gpu_config: GPUConfig) -> tuple[Any, Any, str]:
    """The longest song, the largest batch, and the line that tells them at the end of the status."""
    with_lm = llm_handler.llm_initialized if llm_handler else False
    max_duration = gpu_config.max_duration_with_lm if with_lm else gpu_config.max_duration_without_lm
    max_batch = gpu_config.max_batch_size_with_lm if with_lm else gpu_config.max_batch_size_without_lm
    line = f"📊 GPU Config: tier={gpu_config.tier}, max_duration={max_duration}s, max_batch={max_batch}"
    if gpu_config.available_lm_models:
        line += f", available_lm={gpu_config.available_lm_models}"
    else:
        line += ", LM not available for this GPU tier"
    return max_duration, max_batch, line


def compute_init_defaults(
    init_params: dict[str, Any] | None,
    language: str,
) -> dict[str, Any]:
    """Compute normalized defaults shared by generation interface sections.

    Args:
        init_params: Optional startup parameters passed to the UI layer.
        language: Fallback language code when no language is present in init params.

    Returns:
        A dictionary with computed service, GPU, and control-default values.
    """

    service_pre_initialized = init_params is not None and init_params.get("pre_initialized", False)
    service_mode = init_params is not None and init_params.get("service_mode", False)
    current_language = init_params.get("language", language) if init_params else language

    gpu_config: GPUConfig | None = init_params.get("gpu_config") if init_params else None
    if gpu_config is None:
        gpu_config = get_global_gpu_config()

    lm_initialized = init_params.get("init_llm", False) if init_params else False
    max_duration = (
        gpu_config.max_duration_with_lm
        if lm_initialized
        else gpu_config.max_duration_without_lm
    )
    max_batch_size = (
        gpu_config.max_batch_size_with_lm
        if lm_initialized
        else gpu_config.max_batch_size_without_lm
    )

    cli_batch_size = (init_params or {}).get("default_batch_size")
    if cli_batch_size is not None:
        default_batch_size = min(cli_batch_size, max_batch_size)
    else:
        default_batch_size = min(2, max_batch_size)

    init_lm_default = gpu_config.init_lm_default
    default_offload = gpu_config.offload_to_cpu_default
    default_offload_dit = gpu_config.offload_dit_to_cpu_default

    try:
        import torch

        if hasattr(torch, "xpu") and torch.xpu.is_available():
            default_offload = False
            default_offload_dit = False
    except ImportError:
        pass

    default_quantization = gpu_config.quantization_default
    default_compile = gpu_config.compile_model_default
    if sys.platform == "darwin":
        default_quantization = False
        default_compile = False

    if gpu_config.lm_backend_restriction == "pt_only":
        available_backends = ["pt"]
    elif gpu_config.lm_backend_restriction == "pt_mlx_only":
        available_backends = ["pt", "mlx"]
    else:
        available_backends = ["vllm", "pt", "mlx"]
    recommended_backend = gpu_config.recommended_backend
    if recommended_backend not in available_backends:
        recommended_backend = available_backends[0]

    return {
        "service_pre_initialized": service_pre_initialized,
        "service_mode": service_mode,
        "current_language": current_language,
        "gpu_config": gpu_config,
        "lm_initialized": lm_initialized,
        "max_duration": max_duration,
        "max_batch_size": max_batch_size,
        "default_batch_size": default_batch_size,
        "init_lm_default": init_lm_default,
        "default_offload": default_offload,
        "default_offload_dit": default_offload_dit,
        "default_quantization": default_quantization,
        "default_compile": default_compile,
        "available_backends": available_backends,
        "recommended_backend": recommended_backend,
        "recommended_lm": gpu_config.recommended_lm_model,
    }
