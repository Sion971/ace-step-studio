"""Shared defaults/helpers for generation interface builders."""

from typing import Any

from acestep.studio_api.reload import compute_init_defaults  # noqa: F401  (the form's start values)
from acestep.ui.gradio.events.generation_handlers import is_pure_base_model


def resolve_is_pure_base_model(
    dit_handler: Any,
    init_params: dict[str, Any] | None,
    service_pre_initialized: bool,
) -> bool:
    """Resolve whether current model selection should use pure-base mode behavior.

    Args:
        dit_handler: DiT handler used to inspect available model names.
        init_params: Optional startup parameters that may include selected config path.
        service_pre_initialized: Whether service was already initialized before UI render.

    Returns:
        ``True`` when the selected model should use base-only generation mode options.
    """

    if service_pre_initialized and init_params and "dit_handler" in init_params:
        config_path = init_params.get("config_path", "")
        return is_pure_base_model((config_path or "").lower())

    available_models = dit_handler.get_available_acestep_v15_models()
    default_model = (
        "acestep-v15-xl-turbo"
        if "acestep-v15-xl-turbo" in available_models
        else (available_models[0] if available_models else None)
    )
    actual_model = init_params.get("config_path", default_model) if init_params else default_model
    return is_pure_base_model((actual_model or "").lower())
