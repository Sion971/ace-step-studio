"""Generation for the Studio, as JSON: named fields in, named results out.

The Studio used to call the engine page's button (``/generation_wrapper``) through Gradio's client: 79 values sent in a
fixed order, and the result read by position (``data[8]`` to ``data[11]``), the lyric timing found with a regular
expression among 46 outputs. The work itself is in ``song.py``.
"""
from __future__ import annotations

import os
from typing import Any, Dict

from acestep import cancel
from acestep.studio_api import tasks
from acestep.studio_api.tasks import RequestError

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


class GenerationError(RuntimeError):
    """The engine ran and produced no song; the message is its status."""


def _check_wavelet(name: Any) -> None:
    """Unknown, it broke the song in its middle, with the words of PyWavelets."""
    try:
        import pywt
    except ImportError:  # DCW then does nothing
        return
    if name not in pywt.wavelist(kind="discrete"):
        raise RequestError(f"dcw_wavelet: unknown wavelet: {name}. Use for example haar, db2, db4, sym4, sym8 or coif2.")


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
    if request["dcw_enabled"]:
        _check_wavelet(request["dcw_wavelet"])
    # The page's retake seed is a Textbox: it handed the engine text whatever the Studio sent.
    if request["retake_seed"] is not None:
        request["retake_seed"] = str(request["retake_seed"])
    return request


def _forget_cancel(dit_handler) -> None:
    model = getattr(dit_handler, "model", None)
    if getattr(model, "_cancel_generation", False):
        model._cancel_generation = False


def run_generation(dit_handler, llm_handler, body: Dict[str, Any]) -> Dict[str, Any]:
    """Generate; returns the files, the details text, the status, the seed, the lyric timing and the scores."""
    from acestep.studio_api import song

    request = normalize_request(body)
    with tasks.engine_lock:  # one at a time
        _forget_cancel(dit_handler)  # come after the last song ended, it would stop this one at its first step
        try:
            with cancel.song():
                result = song.generate(dit_handler, llm_handler, request)
        finally:
            _forget_cancel(dit_handler)
    if result.get("files") == []:
        raise GenerationError(result["status"] or "The engine produced no song")
    return result


def start_generation(dit_handler, llm_handler, body: Dict[str, Any]) -> str:
    """Check the request, start the generation in the background and return its task id (RequestError if refused)."""
    normalize_request(body)
    return tasks.start("generate", lambda: run_generation(dit_handler, llm_handler, body))
