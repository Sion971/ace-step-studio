"""The models the engine runs with, for the Studio: read the settings in use, or reload with some of them changed.

The Studio used to read 15 components of the engine page by their number and send them all back to its "Initialize"
button. The page kept its start values, so a reload undid what an earlier one had changed (the quantization after a model
change, the language model after a quantization change). Here the engine holds the settings it runs with, by name, and
loads the models with ``reload.load_models``, as the page does.
"""
import threading
from typing import Any, Dict, Optional

from acestep.gpu_config import get_global_gpu_config
from acestep.studio_api import tasks
from acestep.studio_api.reload import card_limits, compute_init_defaults, load_models
from acestep.studio_api.tasks import RequestError

_TEXT = ("config_path", "device", "lm_model_path", "backend", "vae_checkpoint")
_SWITCHES = ("init_llm", "use_flash_attention", "offload_to_cpu", "offload_dit_to_cpu", "compile_model", "quantization",
             "mlx_dit")
SETTINGS = _TEXT + _SWITCHES


class ServiceError(RuntimeError):
    """The engine could not load the model; the message is the first line of its status."""


def startup_settings(dit_handler, llm_handler, init_params: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """The settings the page's form shows at start, by the same rules (ui/gradio/interfaces/generation_service_config*.py):
    the launch parameters when the engine started with them, else the defaults of the card's tier. One difference: a
    launch model the page does not list ("marcorez8/...") is kept, since it is the one running."""
    import os

    from acestep.gpu_config import find_best_lm_model_on_disk
    from acestep.model_downloader import DEFAULT_VAE_VARIANT, list_available_vae_variants

    try:
        from acestep.models.mlx import mlx_available
        mlx = bool(mlx_available())
    except ImportError:
        mlx = False

    defaults = compute_init_defaults(init_params, "en")
    launched = (init_params or {}) if defaults["service_pre_initialized"] else {}

    models = dit_handler.get_available_acestep_v15_models()
    default_model = next((m for m in ("acestep-v15-xl-turbo", "acestep-v15-turbo") if m in models),
                         models[0] if models else None)
    lms = llm_handler.get_available_5hz_lm_models()
    vaes = list_available_vae_variants()
    env_vae = os.environ.get("ACESTEP_VAE_CHECKPOINT") or ""
    device = launched.get("device", "auto")
    settings = {
        "config_path": launched.get("config_path") or default_model,
        "device": device,
        "init_llm": launched.get("init_llm", defaults["init_lm_default"]),
        "lm_model_path": launched.get("lm_model_path") or find_best_lm_model_on_disk(defaults["recommended_lm"], lms),
        "backend": launched.get("backend") or defaults["recommended_backend"],
        "use_flash_attention": launched.get("use_flash_attention", dit_handler.is_flash_attention_available(device)),
        "offload_to_cpu": launched.get("offload_to_cpu", defaults["default_offload"]),
        "offload_dit_to_cpu": launched.get("offload_dit_to_cpu", defaults["default_offload_dit"]),
        "compile_model": launched.get("compile_model", defaults["default_compile"]),
        "quantization": launched.get("quantization", defaults["default_quantization"]),
        "mlx_dit": launched.get("mlx_dit", mlx),
        "vae_checkpoint": env_vae if env_vae in vaes else DEFAULT_VAE_VARIANT,
    }
    # Check boxes on the page: the launch gives the quantization by its method's name, or None.
    settings.update({name: bool(settings[name]) for name in _SWITCHES})
    return settings


class EngineService:
    """The settings the engine runs with, and the reload that changes them."""

    def __init__(self, dit_handler, llm_handler, init_params: Optional[Dict[str, Any]] = None):
        self._dit, self._llm, self._init_params = dit_handler, llm_handler, init_params
        self._settings: Optional[Dict[str, Any]] = None
        self._guard = threading.Lock()

    def current(self) -> Dict[str, Any]:
        """A copy of the settings in use."""
        with self._guard:
            if self._settings is None:
                self._settings = startup_settings(self._dit, self._llm, self._init_params)
            return dict(self._settings)

    @staticmethod
    def check(changes: Dict[str, Any]) -> None:
        """RequestError, naming the settings, unless each one exists and has the right type."""
        wrong = [name for name, value in changes.items()
                 if not ((name in _SWITCHES and isinstance(value, bool))
                         or (name in _TEXT and isinstance(value, str) and value.strip()))]
        if wrong:
            raise RequestError("unknown setting or wrong type: " + ", ".join(wrong))

    def reload(self, changes: Dict[str, Any]) -> Dict[str, Any]:
        """Load the models again with ``changes``, everything else as it runs. ServiceError when the DiT did not load."""
        self.check(changes)
        with tasks.engine_lock:
            wanted = {**self.current(), **changes}
            status, _ = load_models(self._dit, self._llm, get_global_gpu_config(), **wanted)
            if self._dit.model is None:
                raise ServiceError(str(status).strip().split("\n")[0])
            with self._guard:
                self._settings = wanted
            status = f"{status}\n{card_limits(self._llm, get_global_gpu_config())[2]}"
        return {"status": status, "settings": dict(wanted)}
