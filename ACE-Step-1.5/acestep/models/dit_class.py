"""Which of the engine's six DiT classes a checkpoint folder runs, and loading it with that class.

The DiT used to be loaded with ``AutoModel.from_pretrained(..., trust_remote_code=True)``, which runs the copy of the
model code kept in the checkpoint folder (synced from ``acestep/models/<variant>/``). With transformers 5 that copy is
not the one that runs after the first load: the six variants share one config class (``AceStepConfig``, re-exported by
every ``configuration_acestep_v15.py``), transformers 5 registers the first remote class under that config class, and
every later ``AutoModel.from_pretrained`` in the same process takes the registered class instead of the folder's
(``explicit_local_code`` in auto_factory.py). A switch from XL Turbo to the XL merge then ran the Turbo sampler on the
merge's weights, with no error. Loading with the variant's own class avoids the registry and the remote-code cache.
"""
from __future__ import annotations

import importlib
import json
from pathlib import Path
from typing import Optional

VARIANT_MODULES = {
    "turbo": "acestep.models.turbo.modeling_acestep_v15_turbo",
    "base": "acestep.models.base.modeling_acestep_v15_base",
    "sft": "acestep.models.sft.modeling_acestep_v15_base",
    "xl_turbo": "acestep.models.xl_turbo.modeling_acestep_v15_xl_turbo",
    "xl_base": "acestep.models.xl_base.modeling_acestep_v15_xl_base",
    "xl_sft": "acestep.models.xl_sft.modeling_acestep_v15_xl_base",
}

# File of the model code named by a checkpoint's auto_map -> variant (base/sft and xl_base/xl_sft share a file name).
_CODE_FILE_VARIANTS = {
    "modeling_acestep_v15_turbo": ("turbo", "turbo"),
    "modeling_acestep_v15_base": ("base", "sft"),
    "modeling_acestep_v15_xl_turbo": ("xl_turbo", "xl_turbo"),
    "modeling_acestep_v15_xl_base": ("xl_base", "xl_sft"),
}


def variant_for(checkpoint_path: str | Path) -> Optional[str]:
    """The variant of a checkpoint folder: from its name when the engine knows it, else from its config's auto_map."""
    from acestep.model_downloader import _CHECKPOINT_TO_VARIANT

    folder = Path(checkpoint_path)
    known = _CHECKPOINT_TO_VARIANT.get(folder.name)
    if known:
        return known
    try:
        config = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    ref = str((config.get("auto_map") or {}).get("AutoModel", ""))
    code_file = ref.split("--")[-1].split(".")[0]
    pair = _CODE_FILE_VARIANTS.get(code_file)
    if pair is None:
        return None
    plain, sft = pair
    return sft if "sft" in folder.name.lower() else plain


def dit_class_for(checkpoint_path: str | Path):
    """The engine's ``AceStepConditionGenerationModel`` class for this folder, or None when its variant is unknown."""
    variant = variant_for(checkpoint_path)
    if variant is None:
        return None
    return importlib.import_module(VARIANT_MODULES[variant]).AceStepConditionGenerationModel


def load_dit(checkpoint_path: str | Path, **kwargs):
    """Load a DiT with its variant's class; an unknown folder falls back to its own code (trust_remote_code)."""
    cls = dit_class_for(checkpoint_path)
    if cls is not None:
        return cls.from_pretrained(str(checkpoint_path), **kwargs)
    from transformers import AutoModel

    model = AutoModel.from_pretrained(str(checkpoint_path), trust_remote_code=True, **kwargs)
    # transformers 5 keeps the class it just registered for AceStepConfig: drop it, or the next unknown folder runs it.
    extra = getattr(getattr(AutoModel, "_model_mapping", None), "_extra_content", None)
    if isinstance(extra, dict):
        extra.pop(type(model.config), None)
    return model
