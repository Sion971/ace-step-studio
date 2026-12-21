"""Generation for the Studio, as JSON: named fields in, named results out.

The Studio used to call the engine page's button (``/generation_wrapper``) through Gradio's client: 79 values sent in a
fixed order, and the result read by position (``data[8]`` to ``data[11]``), the lyric timing found with a regular
expression among 46 outputs. This runs the page's own code (``generate_with_batch_management``), so the songs are the
same, and returns its last output by name.
"""
from __future__ import annotations

import os
import threading
import uuid
from typing import Any, Dict, List, Optional

# The fields the page's generate button takes, in its order (ui/gradio/events/wiring/generation_run_wiring.py), less the
# page's own state, which the Studio never sent.
FIELDS = (
    "captions", "lyrics", "bpm", "key_scale", "time_signature", "vocal_language",
    "inference_steps", "guidance_scale", "random_seed_checkbox", "seed",
    "reference_audio", "audio_duration", "batch_size_input", "src_audio",
    "text2music_audio_code_string", "repainting_start", "repainting_end",
    "instruction_display_gen", "audio_cover_strength", "cover_noise_strength", "task_type",
    "no_fsq", "use_adg", "cfg_interval_start", "cfg_interval_end", "shift", "infer_method",
    "sampler_mode", "scheduler_type", "velocity_norm_threshold", "velocity_ema_factor",
    "dcw_enabled", "dcw_mode", "dcw_scaler", "dcw_high_scaler", "dcw_wavelet",
    "custom_timesteps", "audio_format", "mp3_bitrate", "mp3_sample_rate", "lm_temperature",
    "think_checkbox", "lm_cfg_scale", "lm_top_k", "lm_top_p", "lm_negative_prompt",
    "use_cot_metas", "use_cot_caption", "use_cot_language",
    "constrained_decoding_debug", "allow_lm_batch", "auto_score", "auto_lrc",
    "score_scale", "lm_batch_chunk_size", "track_name", "complete_track_classes",
    "enable_normalization", "normalization_db", "fade_in_duration", "fade_out_duration",
    "latent_shift", "latent_rescale", "repaint_mode", "repaint_strength",
    "retake_variance", "retake_seed",
    "flow_edit_morph", "flow_edit_source_caption", "flow_edit_source_lyrics",
    "flow_edit_n_min", "flow_edit_n_max", "flow_edit_n_avg",
    "autogen_checkbox",
)
FILE_FIELDS = ("reference_audio", "src_audio")

# The page's state at a first generation (gr.State values the button also takes).
PAGE_STATE = {"is_format_caption": False, "current_batch_index": 0, "total_batches": 1, "batch_queue": {},
              "generation_params_state": {}}

# Positions in the page's 46 generation outputs (generate_with_progress, last yield).
_FILES, _INFO, _STATUS, _SEED = 8, 9, 10, 11
_SCORES, _LRCS = slice(12, 20), slice(36, 44)

_AUDIO_EXTS = (".mp3", ".flac", ".wav", ".ogg", ".m4a", ".opus", ".aac")

# One generation at a time, as the page's queue did.
_lock = threading.Lock()


class RequestError(ValueError):
    """The request does not match the fields the engine takes."""


class GenerationError(RuntimeError):
    """The engine ran and produced no song; the message is its status."""


def normalize_request(body: Dict[str, Any]) -> Dict[str, Any]:
    """The request as the page handed it to the engine: every field, the retake seed as text, existing files only."""
    missing = [f for f in FIELDS if f not in body]
    unknown = [f for f in body if f not in FIELDS]
    if missing or unknown:
        parts = []
        if missing:
            parts.append("missing: " + ", ".join(missing))
        if unknown:
            parts.append("unknown: " + ", ".join(unknown))
        raise RequestError("; ".join(parts))
    request = {f: body[f] for f in FIELDS}
    for field in FILE_FIELDS:
        value = request[field]
        if value in (None, ""):
            request[field] = None
        elif not isinstance(value, str) or not os.path.isfile(value):
            raise RequestError(f"{field}: no such file: {value}")
    # The page's retake seed is a Textbox: it handed the engine text whatever the Studio sent.
    if request["retake_seed"] is not None:
        request["retake_seed"] = str(request["retake_seed"])
    return request


def _batch_generation():
    from acestep.ui.gradio.events.results.batch_management_wrapper import generate_with_batch_management

    return generate_with_batch_management


def _no_progress(*args, **kwargs):
    return None


def _value(item: Any) -> Any:
    """The value of an output: the page's updates are dicts with a ``value`` (or a skip without one)."""
    if isinstance(item, dict) and item.get("__type__") == "update":
        return item.get("value")
    return item


def run_generation(dit_handler, llm_handler, body: Dict[str, Any]) -> Dict[str, Any]:
    """Generate as the page's button did; returns the files, the details text, the status, the seed and the lyric timing."""
    request = normalize_request(body)
    with _lock:
        last = None
        for last in _batch_generation()(dit_handler, llm_handler, **request, **PAGE_STATE, progress=_no_progress):
            pass
    if not last or len(last) <= _SEED:
        raise GenerationError("The engine produced no result")
    files = last[_FILES]
    if not files:
        raise GenerationError(str(_value(last[_STATUS]) or "The engine produced no song"))
    files = [str(f) for f in files]
    count = sum(1 for f in files if f.lower().endswith(_AUDIO_EXTS))
    lrcs: List[str] = [str(_value(x) or "") for x in last[_LRCS]][:count]
    scores: List[str] = [str(_value(x) or "") for x in last[_SCORES]][:count]
    return {
        "audio_paths": [f for f in files if f.lower().endswith(_AUDIO_EXTS)],
        "files": files,
        "generation_info": str(_value(last[_INFO]) or ""),
        "status": str(_value(last[_STATUS]) or ""),
        "seed": str(_value(last[_SEED]) or ""),
        "lrcs": lrcs,
        "scores": scores,
    }


# --- Tasks: a generation outlasts an HTTP request (several minutes), so the Studio starts it and then asks for it. ---
_tasks: Dict[str, Dict[str, Any]] = {}
_tasks_lock = threading.Lock()
_KEEP_FINISHED = 20


def start_generation(dit_handler, llm_handler, body: Dict[str, Any]) -> str:
    """Check the request, start the generation in the background and return its task id (RequestError if refused)."""
    normalize_request(body)
    task_id = uuid.uuid4().hex
    with _tasks_lock:
        _tasks[task_id] = {"status": "running"}

    def work():
        try:
            outcome = {"status": "succeeded", "result": run_generation(dit_handler, llm_handler, body)}
        except Exception as e:  # noqa: BLE001 - every failure goes back to the Studio as the task's error
            outcome = {"status": "failed", "error": str(e) or type(e).__name__}
        with _tasks_lock:
            _tasks[task_id] = outcome
            finished = [k for k, v in _tasks.items() if v["status"] != "running"]
            for old in finished[:-_KEEP_FINISHED]:
                del _tasks[old]

    threading.Thread(target=work, name=f"studio-generate-{task_id[:8]}", daemon=True).start()
    return task_id


def task_status(task_id: str) -> Optional[Dict[str, Any]]:
    """``{"status": "running"}``, ``{"status": "succeeded", "result": ...}`` or ``{"status": "failed", "error": ...}``."""
    with _tasks_lock:
        task = _tasks.get(task_id)
        return dict(task) if task is not None else None
