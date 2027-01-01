"""
Trainer helper functions for FixedLoRATrainer.

Contains checkpoint save/resume, adapter verification, memory
configuration, and module wrapper introspection -- extracted from
``trainer_fixed.py`` to keep it under the LOC limit.
"""

from __future__ import annotations

import json
import logging
import os
import random
import shutil
import time
from pathlib import Path
from typing import Any, Callable, Generator, Optional, Tuple

import torch
import torch.nn as nn

from acestep.training.lora_checkpoint import (
    load_training_checkpoint,
    readable,
    save_lora_weights,
)
from acestep.training.lokr_utils import (
    save_lokr_weights,
    load_lokr_weights,
)
from acestep.training_v2.optim import saved_optimizer, skip_steps
from acestep.training_v2.ui import TrainingUpdate

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Module introspection
# ---------------------------------------------------------------------------


def iter_module_wrappers(module: nn.Module) -> list:
    """Collect wrapper-chain modules (Fabric/PEFT/compile wrappers).

    Walks ``_forward_module``, ``_orig_mod``, ``base_model``, ``model``,
    and ``module`` attributes to find all wrapped layers.  Ported from
    ACE-Step's ``trainer.py`` to ensure parity.
    """
    modules: list = []
    stack = [module]
    visited: set = set()
    while stack:
        current = stack.pop()
        if not isinstance(current, nn.Module):
            continue
        mid = id(current)
        if mid in visited:
            continue
        visited.add(mid)
        modules.append(current)
        for attr in ("_forward_module", "_orig_mod", "base_model", "model", "module"):
            child = getattr(current, attr, None)
            if isinstance(child, nn.Module):
                stack.append(child)
    return modules


# ---------------------------------------------------------------------------
# Memory configuration
# ---------------------------------------------------------------------------


def configure_memory_features(decoder: nn.Module) -> tuple:
    """Enable gradient checkpointing, disable use_cache, and enable
    input_require_grads across all wrapper layers of *decoder*.

    Mirrors ACE-Step's ``_configure_training_memory_features()`` exactly
    so that VRAM usage is identical.

    Returns:
        ``(checkpointing_enabled, cache_disabled, input_grads_enabled)``
    """
    ckpt_enabled = False
    cache_disabled = False
    input_grads_enabled = False

    for mod in iter_module_wrappers(decoder):
        # 1. Gradient checkpointing
        if hasattr(mod, "gradient_checkpointing_enable"):
            try:
                mod.gradient_checkpointing_enable()
                ckpt_enabled = True
            except Exception:
                pass
        elif hasattr(mod, "gradient_checkpointing"):
            try:
                mod.gradient_checkpointing = True
                ckpt_enabled = True
            except Exception:
                pass

        # 2. PEFT + checkpointing needs input embeddings to carry grads
        if hasattr(mod, "enable_input_require_grads"):
            try:
                mod.enable_input_require_grads()
                hook_ok = bool(getattr(mod, "_acestep_input_grads_hook_enabled", False))
                has_hook = getattr(mod, "_require_grads_hook", None) is not None
                if hook_ok or has_hook:
                    input_grads_enabled = True
            except Exception:
                pass

        # 3. Disable use_cache (frees KV-cache memory)
        cfg = getattr(mod, "config", None)
        if cfg is not None and hasattr(cfg, "use_cache"):
            try:
                if getattr(cfg, "use_cache", None) is not False:
                    cfg.use_cache = False
                    cache_disabled = True
            except Exception:
                pass

    return ckpt_enabled, cache_disabled, input_grads_enabled


def offload_non_decoder(model: nn.Module) -> int:
    """Move encoder/VAE/non-decoder submodules to CPU. Returns count offloaded."""
    count = 0
    for name in (
        "music_encoder",
        "lyric_encoder",
        "timbre_encoder",
        "condition_projection",
        "vae",
        "text_encoder",
        "attention_pooler",
    ):
        sub = getattr(model, name, None)
        if sub is not None and isinstance(sub, nn.Module):
            sub.to("cpu")
            count += 1
    return count


# ---------------------------------------------------------------------------
# Adapter-aware save helpers
# ---------------------------------------------------------------------------


def save_adapter_flat(trainer: Any, output_dir: str) -> None:
    """Save adapter weights directly into *output_dir* (no nesting).

    Writes ``adapter_config.json`` and ``adapter_model.safetensors``
    (or LoKR equivalent) directly into *output_dir* so that
    inference tools can point straight at this directory.
    """
    module = trainer.module
    assert module is not None
    os.makedirs(output_dir, exist_ok=True)

    if trainer.adapter_type == "lokr":
        if module.lycoris_net is None:
            logger.error(
                "[BUG] adapter_type is 'lokr' but lycoris_net is None -- "
                "cannot save LoKR weights.  This indicates a configuration or "
                "injection error.  Refusing to silently save as LoRA."
            )
            raise RuntimeError(
                "LoKR adapter type was requested but no LyCORIS network is "
                "attached to the training module.  Cannot save weights."
            )
        lokr_meta = {"lokr_config": module.adapter_config.to_dict()}
        save_lokr_weights(module.lycoris_net, output_dir, metadata=lokr_meta)
    else:
        # Access the decoder directly (PeftModel after LoRA injection,
        # possibly wrapped by Fabric's _FabricModule after setup).
        # Do NOT use _unwrap_decoder here -- that function strips the PEFT
        # wrapper and returns the base DiT model, causing save_pretrained()
        # to write the full model instead of the adapter-only files.
        raw_decoder = module.model.decoder
        # Strip Fabric wrappers only (_forward_module chain).
        while hasattr(raw_decoder, "_forward_module"):
            raw_decoder = raw_decoder._forward_module
        if hasattr(raw_decoder, "save_pretrained"):
            raw_decoder.save_pretrained(output_dir)
            logger.info("[OK] LoRA adapter saved to %s", output_dir)
        else:
            # Fallback for non-PEFT models
            save_lora_weights(module.model, output_dir)


def save_checkpoint(
    trainer: Any,
    optimizer: Any,
    scheduler: Any,
    epoch: int,
    global_step: int,
    ckpt_dir: str,
) -> None:
    """Save a resumable checkpoint that is also inference-ready.

    Adapter files (``adapter_config.json``, ``adapter_model.safetensors``)
    are saved flat in *ckpt_dir* (same layout as ``save_final``), so
    users can point inference tools directly at any checkpoint.
    ``training_state.pt`` is saved alongside for resume support.

    *ckpt_dir* appears once everything is written: on a full disk, the weights were there without their state, and the run
    resumed from them began again at epoch 0.
    """
    folder = Path(ckpt_dir)
    for left in folder.parent.glob(f"{_UNFINISHED}*"):  # by a run killed while it saved
        shutil.rmtree(left, ignore_errors=True)
    unfinished = folder.with_name(_UNFINISHED + folder.name)
    try:
        _write_checkpoint(trainer, optimizer, scheduler, epoch, global_step, str(unfinished))
        for file in unfinished.rglob("*"):
            if file.is_file():
                _once_free(lambda file=file: _to_disk(file))
        if folder.exists():
            _once_free(lambda: shutil.rmtree(folder))
        _once_free(lambda: unfinished.rename(folder))
    except PermissionError as exc:
        shutil.rmtree(unfinished, ignore_errors=True)
        raise RuntimeError(f"the checkpoint of epoch {epoch} was not saved: another program (an antivirus?) holds its files, or the "
                           f"folder cannot be written ({exc})") from exc
    except Exception as exc:
        shutil.rmtree(unfinished, ignore_errors=True)
        raise RuntimeError(f"the checkpoint of epoch {epoch} was not saved, is the disk full? ({exc})") from exc

    logger.info("Training checkpoint saved to %s (epoch %d, step %d)", ckpt_dir, epoch, global_step)


_UNFINISHED = ".unfinished-"
_HELD_SECONDS = 10


def _once_free(action: Callable[[], Any]) -> None:
    """Windows refuses to rename or delete what another program reads, and an antivirus reads a file just after its write."""
    give_up = time.monotonic() + _HELD_SECONDS
    while True:
        try:
            action()
            return
        except PermissionError:
            if time.monotonic() >= give_up:
                raise
            time.sleep(0.25)


def _to_disk(file: Path) -> None:
    with open(file, "rb+") as written:
        os.fsync(written.fileno())


def _write_checkpoint(trainer: Any, optimizer: Any, scheduler: Any, epoch: int, global_step: int, ckpt_dir: str) -> None:
    """The files of ``save_checkpoint``."""
    save_adapter_flat(trainer, ckpt_dir)

    # Save optimizer / scheduler / progress for resume
    training_state = {
        "epoch": epoch,
        "global_step": global_step,
        "optimizer_state_dict": optimizer.state_dict(),
        "scheduler_state_dict": scheduler.state_dict(),
    }
    state_path = os.path.join(ckpt_dir, "training_state.pt")
    torch.save(training_state, state_path)

    # Also write a safetensors file with epoch/global_step so that
    # load_training_checkpoint (which reads .safetensors) can restore
    # training progress metadata.
    try:
        from safetensors.torch import save_file as _save_safetensors

        meta_tensors = {
            "epoch": torch.tensor([epoch], dtype=torch.int64),
            "global_step": torch.tensor([global_step], dtype=torch.int64),
        }
        sf_path = os.path.join(ckpt_dir, "training_state.safetensors")
        _save_safetensors(meta_tensors, sf_path)
    except Exception as exc:
        logger.debug("Could not write training_state.safetensors: %s", exc)


def save_final(trainer: Any, output_dir: str) -> None:
    """Save final adapter weights (inference-ready, no training state)."""
    save_adapter_flat(trainer, output_dir)
    verify_saved_adapter(output_dir)


def verify_saved_adapter(output_dir: str) -> None:
    """Check saved adapter weights exist and are non-trivial.

    Loads the safetensors file, counts non-zero parameters, and logs
    a warning if the weights appear to be all zeros (which would mean
    the LoRA has no effect during inference).
    """
    safetensors_path = os.path.join(output_dir, "adapter_model.safetensors")
    config_path = os.path.join(output_dir, "adapter_config.json")

    # LoKR uses a different file name
    if not os.path.exists(safetensors_path):
        lokr_path = os.path.join(output_dir, "lokr_weights.safetensors")
        if os.path.exists(lokr_path):
            logger.info("[OK] LoKR weights saved: %s", lokr_path)
            return
        logger.warning(
            "[WARN] No adapter weights found in %s -- check save path",
            output_dir,
        )
        return

    try:
        from safetensors.torch import load_file

        weights = load_file(safetensors_path)
        total_params = 0
        nonzero_params = 0
        max_abs = 0.0
        with torch.no_grad():
            for tensor in weights.values():
                total_params += tensor.numel()
                nonzero_params += int((tensor != 0).sum().item())
                max_abs = max(max_abs, tensor.abs().max().item())

        if nonzero_params == 0:
            logger.warning(
                "[WARN] All saved LoRA weights are ZERO -- "
                "the adapter will have no effect during inference. "
                "Training may not have converged."
            )
        else:
            pct = 100.0 * nonzero_params / max(total_params, 1)
            logger.info(
                "[OK] Adapter verified: %s params, %s non-zero (%.1f%%), max|w|=%.6f",
                f"{total_params:,}",
                f"{nonzero_params:,}",
                pct,
                max_abs,
            )

        if not os.path.exists(config_path):
            logger.warning(
                "[WARN] adapter_config.json missing in %s -- "
                "inference tools will not be able to load this adapter",
                output_dir,
            )
    except Exception as exc:
        logger.warning("[WARN] Could not verify adapter: %s", exc)


def load_lora_state(decoder: nn.Module, state_dict: dict) -> None:
    """Put saved LoRA weights back in the decoder; raises when they are not its own.

    PEFT saves "...lora_A.weight" and names it "...lora_A.default.weight" in the model: ``load_state_dict(strict=False)``
    matched none of them, without a word, and the run went on from an empty LoRA.
    """
    from peft import get_peft_model_state_dict, set_peft_model_state_dict

    while hasattr(decoder, "_forward_module"):
        decoder = decoder._forward_module
    own = get_peft_model_state_dict(decoder, save_embedding_layers=False)
    if set(own) != set(state_dict):
        raise ValueError(f"its weights are not those of this LoRA ({len(set(own) & set(state_dict))} of {len(own)} found): "
                         "the attention type and the model must be the same")
    for name, value in state_dict.items():
        if value.shape != own[name].shape:
            was, now = (min(t.shape) for t in (value, own[name]))
            raise ValueError(f"it was made with rank {was}, and rank {now} is asked: the rank must be the same")
    set_peft_model_state_dict(decoder, state_dict)


def _peft_alpha(decoder: nn.Module) -> Any:
    while hasattr(decoder, "_forward_module"):
        decoder = decoder._forward_module
    return decoder.peft_config["default"].lora_alpha


def check_epochs_left(start_epoch: int, max_epochs: int) -> None:
    """A run with no epoch left to do would end as a finished training, having learned nothing."""
    if start_epoch >= max_epochs:
        raise ValueError(f"it is at epoch {start_epoch} and {max_epochs} are asked: nothing left to train, ask for more epochs")


def check_same_optimizer(state: dict, optimizer: Any) -> None:
    """The state of one optimizer means nothing to another: the run broke at its first step, or went on without its state."""
    was, now = saved_optimizer(state), type(getattr(optimizer, "optimizer", optimizer)).__name__.lower()
    if was and was != now:
        raise ValueError(f"it was made with the optimizer {was}, and {now} is asked: the optimizer must be the same")


def resume_checkpoint(
    trainer: Any,
    resume_path: str,
    optimizer: Any,
) -> Generator[TrainingUpdate, None, Optional[Tuple[int, int]]]:
    """Resume from a checkpoint directory. Returns (start_epoch, global_step), or None for weights without a training state.

    Raises when the weights cannot be taken back: starting again from nothing would look like a resumed run.
    The optimizer takes back its state, but not its rate (see ``resume_schedule``) nor its weight decay: those asked now hold.
    """
    own = getattr(optimizer, "optimizer", optimizer)  # Fabric's wrapper keeps the groups from before the load
    asked = [{name: group[name] for name in ("lr", "initial_lr", "weight_decay") if name in group} for group in own.param_groups]
    resumed = yield from _resume_state(trainer, resume_path, optimizer)
    for group, rates in zip(own.param_groups, asked):
        group.update(rates)
    return resumed


def seed_run(seed: int, start_epoch: int = 0) -> None:
    """The chance of a run: the order of the songs, the noise, the instants. A resumed run has its own, or it would draw those of
    epochs 1, 2, 3 again."""
    torch.manual_seed(seed + start_epoch)  # the cards too
    random.seed(seed + start_epoch)


def check_same_alpha(was: Any, now: Any) -> None:
    """Alpha multiplies the weights: another one changes the strength of what is already learned."""
    if was is not None and now is not None and float(was) != float(now):
        raise ValueError(f"it was made with alpha {was:g}, and alpha {now:g} is asked: alpha must be the same")


def _lokr_settings(weights_path: str) -> dict:
    """The settings ``save_adapter_flat`` wrote with LoKr weights; empty for a file without them."""
    from safetensors import safe_open

    with safe_open(weights_path, framework="pt") as weights:
        return json.loads((weights.metadata() or {}).get("lokr_config") or "{}")


def resume_schedule(scheduler: Any, start_epoch: int, steps_per_epoch: int, max_epochs: int) -> TrainingUpdate:
    """Put the new schedule at the epoch resumed. The checkpoint's own was made for the rate and the number of epochs of its run:
    with more epochs, cosine rose again and linear stayed at its end."""
    step = start_epoch * steps_per_epoch
    skip_steps(scheduler, step)
    return TrainingUpdate(
        0, 0.0, f"[INFO] Learning rate: {scheduler.get_last_lr()[0]:.4g} at step {step} of {max_epochs * steps_per_epoch}", kind="info",
    )


def _resume_state(
    trainer: Any,
    resume_path: str,
    optimizer: Any,
) -> Generator[TrainingUpdate, None, Optional[Tuple[int, int]]]:
    """The weights, the optimizer's state and the progress of ``resume_checkpoint``."""
    module = trainer.module
    assert module is not None
    ckpt_dir = Path(resume_path)

    # Normalize: if user pointed to a file inside the checkpoint dir,
    # use the containing directory instead.
    if ckpt_dir.is_file():
        logger.info(
            "resume_from points to a file (%s) -- using parent directory %s",
            ckpt_dir.name,
            ckpt_dir.parent,
        )
        ckpt_dir = ckpt_dir.parent

    # -- Detect format: LoKR uses lokr_weights.safetensors ---------------
    lokr_weights_path = ckpt_dir / "lokr_weights.safetensors"
    state_path = ckpt_dir / "training_state.pt"

    if lokr_weights_path.exists() and module.lycoris_net is not None:
        # LoKR resume
        if trainer.adapter_type != "lokr":
            logger.warning(
                "[WARN] Found lokr_weights.safetensors but adapter_type is '%s' "
                "-- loading as LoKR anyway",
                trainer.adapter_type,
            )
        try:
            with readable(lokr_weights_path):
                was = _lokr_settings(str(lokr_weights_path))
            mismatch = load_lokr_weights(module.lycoris_net, str(lokr_weights_path))  # the names missing or unknown
        except RuntimeError as exc:  # other shapes
            raise ValueError("it was made with another rank or other LoKr settings: they must be the same") from exc
        if mismatch:
            raise ValueError("its weights are not those of this LoKr: the attention type and the model must be the same")
        check_same_alpha(was.get("linear_alpha"), module.adapter_config.linear_alpha)
        if state_path.exists():
            with readable(state_path):
                state = torch.load(
                    str(state_path), map_location=module.device, weights_only=False
                )
            epoch = state.get("epoch", 0)
            step = state.get("global_step", 0)
            if "optimizer_state_dict" in state:
                check_same_optimizer(state["optimizer_state_dict"], optimizer)
                optimizer.load_state_dict(state["optimizer_state_dict"])
            yield TrainingUpdate(
                0,
                0.0,
                f"[OK] Resumed LoKR from epoch {epoch}, step {step}",
                kind="info",
            )
            return (epoch, step)
        yield TrainingUpdate(
            0, 0.0, "[OK] LoKR weights loaded (no training state)", kind="info"
        )
        return None

    if trainer.adapter_type == "lokr":
        raise ValueError("there are no LoKr weights in it (is it the checkpoint of a LoRA?)")

    # LoRA resume (original logic)
    ckpt_info = load_training_checkpoint(
        str(ckpt_dir),
        optimizer=optimizer,
        device=module.device,
    )
    if ckpt_info["adapter_path"]:
        adapter_path = ckpt_info["adapter_path"]
        aw_path = os.path.join(adapter_path, "adapter_model.safetensors")
        if not os.path.exists(aw_path):
            aw_path = os.path.join(adapter_path, "adapter_model.bin")

        if os.path.exists(aw_path):
            from safetensors.torch import load_file

            with readable(aw_path):
                state_dict = (
                    load_file(aw_path)
                    if aw_path.endswith(".safetensors")
                    else torch.load(aw_path, map_location=module.device, weights_only=True)
                )
            load_lora_state(module.model.decoder, state_dict)
            config_path = os.path.join(adapter_path, "adapter_config.json")
            if os.path.exists(config_path):
                with open(config_path, encoding="utf-8") as f:
                    was = json.load(f).get("lora_alpha")
                check_same_alpha(was, _peft_alpha(module.model.decoder))
            check_same_optimizer(optimizer.state_dict(), optimizer)  # the one just loaded

            start_epoch = ckpt_info["epoch"]
            g_step = ckpt_info["global_step"]
            parts = [f"[OK] Resumed from epoch {start_epoch}, step {g_step}"]
            if ckpt_info["loaded_optimizer"]:
                parts.append("optimizer OK")
            yield TrainingUpdate(0, 0.0, ", ".join(parts), kind="info")
            return (start_epoch, g_step)
        raise ValueError("there are no LoRA weights in it (is it the checkpoint of a LoKr?)")
    raise ValueError("not a checkpoint folder inside the ACE-Step folder")
