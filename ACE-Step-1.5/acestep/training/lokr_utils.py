"""
LoKr utilities for ACE-Step training and inference.

This module integrates LyCORIS LoKr adapters with the ACE-Step decoder.
"""

import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple

import torch
import torch.nn as nn
from loguru import logger

from acestep.training.configs import LoKRConfig
from acestep.training.path_safety import safe_path

try:
    from lycoris import LycorisNetwork, create_lycoris

    LYCORIS_AVAILABLE = True
except ImportError:
    LYCORIS_AVAILABLE = False
    LycorisNetwork = Any  # type: ignore[assignment,misc]
    logger.warning(
        "LyCORIS library not installed. LoKr training/inference unavailable. "
        "Install with: pip install lycoris-lora"
    )


def check_lycoris_available() -> bool:
    """Check if LyCORIS is importable."""
    return LYCORIS_AVAILABLE


def _clean_targets(target_modules) -> List[str]:
    return [str(t).strip() for t in (target_modules or []) if str(t).strip()]


def _target_pattern(target: str) -> str:
    """A target matches the end of a layer's path on whole segments: ``q_proj`` any ``....q_proj``."""
    return rf"(?:.*\.)?{re.escape(target)}$"


def unmatched_lokr_targets(decoder, target_modules) -> List[str]:
    """The targets that name no linear or convolution layer of ``decoder``, by the rule of ``lokr_preset``.

    LyCORIS only says how many layers it wrapped in all: a misspelt target among good ones would just train fewer
    layers (``["q_proj", "x_proj"]`` trained the q_proj layers and nothing said so).
    """
    names = [name for name, module in decoder.named_modules()
             if isinstance(module, (nn.Linear, nn.Conv1d, nn.Conv2d))]
    return [t for t in _clean_targets(target_modules)
            if not any(re.match(_target_pattern(t), name) for name in names)]


def lokr_preset(target_modules) -> Dict[str, Any]:
    """The LyCORIS preset that puts a LoKr adapter on the target layers, and only on them.

    Used by training (``inject_lokr_into_dit``) and by generation (``lora/lifecycle.py``), so a file trained here
    loads onto the same layers there.

    LyCORIS wraps a layer either by its class (``target_module``) or by its path (``target_name``):

    - ``target_module`` defaults to every ``Linear`` (and the norm and conv classes). Left at its default, all the
      linear layers of the decoder got an adapter: 360 on the XL, the MLP and the embeddings included. The ones
      that were not targets were then frozen and stayed at zero (no effect on the sound), but they still rebuilt
      their weight at each call, twice per training step and at each generation step: LoKr trained about 1.6 times
      slower than LoRA (104 s against 65 s per XL epoch, 2026-11-02).
    - ``target_name`` is matched with ``re.match`` from the start of the full path (``layers.0.self_attn.q_proj``):
      the bare names ``q_proj``... matched nothing ("No modules matched" warning).

    Here no class is targeted, and each target must match the end of the path on whole segments: ``q_proj`` any
    ``....q_proj`` (self and cross attention), ``self_attn.q_proj`` only ``....self_attn.q_proj``. Every key is
    set because the preset is class-level state in LyCORIS: nothing must stay from an earlier call.
    """
    patterns = [_target_pattern(t) for t in _clean_targets(target_modules)]
    return {
        "target_module": [],
        "unet_target_module": [],
        "target_name": patterns,
        "unet_target_name": patterns,
        "module_algo_map": {},
        "name_algo_map": {},
        "exclude_name": [],
        "use_fnmatch": False,
    }


def inject_lokr_into_dit(
    model,
    lokr_config: LoKRConfig,
    multiplier: float = 1.0,
) -> Tuple[Any, "LycorisNetwork", Dict[str, Any]]:
    """
    Inject LoKr adapters into the decoder.

    Returns:
        Tuple: (model, lycoris_network, info_dict)
    """
    if not LYCORIS_AVAILABLE:
        raise ImportError(
            "LyCORIS library is required for LoKr training. "
            "Install with: pip install lycoris-lora"
        )

    decoder = model.decoder

    # Freeze all existing params before creating adapter params.
    for _, param in model.named_parameters():
        param.requires_grad = False

    # Each target must name a layer: checked before anything is created, so a typo stops the training at once.
    missing = unmatched_lokr_targets(decoder, lokr_config.target_modules)
    if missing:
        raise ValueError(
            f"LoKr: no layer of the decoder matches the target(s) {missing} (targets: {lokr_config.target_modules}; "
            "expected names such as q_proj, k_proj, v_proj, o_proj, or self_attn.q_proj / cross_attn.q_proj)."
        )
    LycorisNetwork.apply_preset(lokr_preset(lokr_config.target_modules))

    lycoris_net = create_lycoris(
        decoder,
        multiplier,
        linear_dim=lokr_config.linear_dim,
        linear_alpha=lokr_config.linear_alpha,
        algo="lokr",
        factor=lokr_config.factor,
        decompose_both=lokr_config.decompose_both,
        use_tucker=lokr_config.use_tucker,
        use_scalar=lokr_config.use_scalar,
        full_matrix=lokr_config.full_matrix,
        bypass_mode=lokr_config.bypass_mode,
        rs_lora=lokr_config.rs_lora,
        unbalanced_factorization=lokr_config.unbalanced_factorization,
    )

    if lokr_config.weight_decompose:
        try:
            lycoris_net = create_lycoris(
                decoder,
                multiplier,
                linear_dim=lokr_config.linear_dim,
                linear_alpha=lokr_config.linear_alpha,
                algo="lokr",
                factor=lokr_config.factor,
                decompose_both=lokr_config.decompose_both,
                use_tucker=lokr_config.use_tucker,
                use_scalar=lokr_config.use_scalar,
                full_matrix=lokr_config.full_matrix,
                bypass_mode=lokr_config.bypass_mode,
                rs_lora=lokr_config.rs_lora,
                unbalanced_factorization=lokr_config.unbalanced_factorization,
                dora_wd=True,
            )
        except Exception as exc:
            logger.warning(f"DoRA mode not supported in current LyCORIS build: {exc}")

    lycoris_net.apply_to()

    # Keep a reference on decoder so it stays discoverable after wrappers.
    # Always refresh this reference to avoid stale nets from earlier runs.
    decoder._lycoris_net = lycoris_net

    # The preset only creates adapters on the target layers: all of them train.
    loras = list(getattr(lycoris_net, "loras", []) or [])
    if not loras:
        raise ValueError(
            f"LoKr: no layer of the decoder matches the targets {lokr_config.target_modules} "
            "(expected names such as q_proj, k_proj, v_proj, o_proj, or self_attn.q_proj / cross_attn.q_proj)."
        )
    lokr_param_list = []
    for module in loras:
        for param in module.parameters():
            param.requires_grad = True
            lokr_param_list.append(param)
    logger.info(f"LoKr: {len(loras)} target layers for targets={lokr_config.target_modules}")

    # De-duplicate possible shared params.
    unique_params = {id(p): p for p in lokr_param_list}
    total_params = sum(p.numel() for p in model.parameters())
    lokr_params = sum(p.numel() for p in unique_params.values())
    trainable_params = sum(p.numel() for p in unique_params.values() if p.requires_grad)

    info = {
        "total_params": total_params,
        "lokr_params": lokr_params,
        "trainable_params": trainable_params,
        "trainable_ratio": trainable_params / total_params if total_params > 0 else 0.0,
        "linear_dim": lokr_config.linear_dim,
        "linear_alpha": lokr_config.linear_alpha,
        "factor": lokr_config.factor,
        "algo": "lokr",
        "target_modules": lokr_config.target_modules,
    }

    logger.info("LoKr injected into decoder")
    logger.info(
        f"LoKr trainable params: {trainable_params:,}/{total_params:,} "
        f"({info['trainable_ratio']:.2%})"
    )
    return model, lycoris_net, info


def save_lokr_weights(
    lycoris_net: "LycorisNetwork",
    output_dir: str,
    dtype: Optional[torch.dtype] = None,
    metadata: Optional[Dict[str, str]] = None,
) -> str:
    """Save LoKr weights to safetensors."""
    output_dir = safe_path(output_dir)
    os.makedirs(output_dir, exist_ok=True)
    weights_path = os.path.join(output_dir, "lokr_weights.safetensors")

    save_metadata: Dict[str, str] = {"algo": "lokr", "format": "lycoris"}
    if metadata:
        for key, value in metadata.items():
            if value is None:
                continue
            if isinstance(value, str):
                save_metadata[key] = value
            else:
                save_metadata[key] = json.dumps(value, ensure_ascii=True)

    lycoris_net.save_weights(weights_path, dtype=dtype, metadata=save_metadata)
    logger.info(f"LoKr weights saved to {weights_path}")
    return weights_path


def load_lokr_weights(lycoris_net: "LycorisNetwork", weights_path: str) -> Dict[str, Any]:
    """Load LoKr weights into an injected LyCORIS network."""
    weights_path = safe_path(weights_path)
    if not os.path.exists(weights_path):
        raise FileNotFoundError(f"LoKr weights not found: {weights_path}")
    result = lycoris_net.load_weights(weights_path)
    logger.info(f"LoKr weights loaded from {weights_path}")
    return result


def save_lokr_training_checkpoint(
    lycoris_net: "LycorisNetwork",
    optimizer,
    scheduler,
    epoch: int,
    global_step: int,
    output_dir: str,
    lokr_config: Optional[LoKRConfig] = None,
    run_metadata: Optional[Dict[str, Any]] = None,
) -> str:
    """Save LoKr weights plus optimizer/scheduler state."""
    output_dir = safe_path(output_dir)
    os.makedirs(output_dir, exist_ok=True)

    metadata: Dict[str, Any] = {}
    if lokr_config is not None:
        metadata["lokr_config"] = lokr_config.to_dict()
    if run_metadata is not None:
        metadata["run_metadata"] = run_metadata
    metadata = metadata or None
    save_lokr_weights(lycoris_net, output_dir, metadata=metadata)

    state = {
        "epoch": epoch,
        "global_step": global_step,
        "optimizer_state_dict": optimizer.state_dict(),
        "scheduler_state_dict": scheduler.state_dict(),
    }
    if lokr_config is not None:
        state["lokr_config"] = lokr_config.to_dict()
    if run_metadata is not None:
        state["run_metadata"] = run_metadata

    state_path = os.path.join(output_dir, "training_state.pt")
    torch.save(state, state_path)
    logger.info(f"LoKr checkpoint saved to {output_dir} (epoch={epoch}, step={global_step})")
    return output_dir
