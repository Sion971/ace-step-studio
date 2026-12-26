"""A generation from the request to the files, without Gradio.

This was the code of the page's button (``ui/gradio/events/results/generation_progress.py``), written to refresh 46
components of the page while it worked. The Studio waits for the result: ``generate`` does the same work once, in the same
order, and names what it returns. The page, when it is used, calls the same functions for each step.
"""
import json
import os
import time
from typing import Any, Dict, List, Mapping, Optional, Tuple

import torch
from loguru import logger

from acestep import cancel, gc_utils
from acestep.audio_utils import AudioExportDegradedError, save_audio
from acestep.core.scoring.song_score import calculate_score_handler
from acestep.gpu_config import check_batch_size_limit, check_duration_limit, get_global_gpu_config
from acestep.inference import GenerationConfig, GenerationParams, generate_music
from acestep.ui.gradio.events.results.generation_info import DEFAULT_RESULTS_DIR, _build_generation_info
from acestep.ui.gradio.events.results.generation_task_type import resolve_no_fsq_task_type
from acestep.ui.gradio.i18n import t

MAX_SONGS = 8


def read_timesteps(text: Optional[str], inference_steps: int) -> Tuple[Optional[List[float]], str, str]:
    """The steps typed by hand ("0.97, 0.76, ..."): the list or None, a short note, and the warning to show if any."""
    values = [v.strip() for v in (text or "").split(",") if v.strip()]
    if not values:
        return None, "", ""
    if values[-1] != "0":
        values.append("0")
    try:
        timesteps = [float(v) for v in values]
    except ValueError:
        return None, "Invalid format", t("messages.invalid_timesteps_format")
    if any(ts < 0 or ts > 1 for ts in timesteps):
        return None, "Out of range", t("messages.timesteps_out_of_range")
    steps = len(timesteps) - 1
    if steps != inference_steps:
        return (timesteps, f"Using {steps} steps from timesteps",
                t("messages.timesteps_count_mismatch", actual=steps, expected=inference_steps))
    return timesteps, "", ""


def within_limits(duration, batch_size, lm_initialized: bool) -> Tuple[Any, Any, List[str]]:
    """The length and the number of songs the card allows, and the warnings when they were reduced."""
    gpu = get_global_gpu_config()
    warnings = []
    if duration is not None and duration > 0:
        allowed, message = check_duration_limit(duration, gpu, lm_initialized)
        if not allowed:
            duration = min(duration, gpu.max_duration_with_lm if lm_initialized else gpu.max_duration_without_lm)
            warnings.append(message)
            logger.warning(f"Duration clamped to {duration}s due to GPU memory limits")
    if batch_size is not None and batch_size > 0:
        allowed, message = check_batch_size_limit(int(batch_size), gpu, lm_initialized)
        if not allowed:
            batch_size = min(int(batch_size), gpu.max_batch_size_with_lm if lm_initialized else gpu.max_batch_size_without_lm)
            warnings.append(message)
            logger.warning(f"Batch size clamped to {batch_size} due to GPU memory limits")
    return duration, batch_size, warnings


def generation_inputs(request: Mapping[str, Any]) -> Tuple[GenerationParams, GenerationConfig, List[str]]:
    """The engine's parameters for a request (``generation.FIELDS``), and the warnings to show."""
    r = request
    timesteps, _, warning = read_timesteps(r["custom_timesteps"], r["inference_steps"])
    task_type = resolve_no_fsq_task_type(r["task_type"], bool(r["no_fsq"]))
    think = r["think_checkbox"]
    # The codes typed by hand are for text2music without the language model; a cover or a repaint never uses them.
    codes = r["text2music_audio_code_string"] if task_type == "text2music" and not think else ""
    # text2music uses a source audio only for the flow-edit morph, which starts from it.
    src_audio = None if task_type == "text2music" and not r["flow_edit_morph"] else r["src_audio"]

    def number(name, kind, default):
        return kind(r[name]) if r[name] is not None else default

    retake_seed = r["retake_seed"]
    params = GenerationParams(
        task_type=task_type,
        instruction=r["instruction_display_gen"],
        reference_audio=r["reference_audio"],
        src_audio=src_audio,
        audio_codes=codes,
        caption=r["captions"] or "",
        lyrics=r["lyrics"] or "",
        instrumental=False,
        vocal_language=r["vocal_language"],
        bpm=r["bpm"],
        keyscale=r["key_scale"],
        timesignature=r["time_signature"],
        duration=r["audio_duration"],
        inference_steps=len(timesteps) - 1 if timesteps is not None else r["inference_steps"],
        guidance_scale=r["guidance_scale"],
        use_adg=r["use_adg"],
        cfg_interval_start=r["cfg_interval_start"],
        cfg_interval_end=r["cfg_interval_end"],
        shift=r["shift"],
        infer_method=r["infer_method"],
        sampler_mode=r["sampler_mode"],
        scheduler_type=r["scheduler_type"],
        velocity_norm_threshold=r["velocity_norm_threshold"],
        velocity_ema_factor=r["velocity_ema_factor"],
        dcw_enabled=r["dcw_enabled"],
        dcw_mode=r["dcw_mode"],
        dcw_scaler=r["dcw_scaler"],
        dcw_high_scaler=r["dcw_high_scaler"],
        dcw_wavelet=r["dcw_wavelet"],
        timesteps=timesteps,
        repainting_start=r["repainting_start"],
        repainting_end=r["repainting_end"],
        audio_cover_strength=r["audio_cover_strength"],
        cover_noise_strength=r["cover_noise_strength"],
        thinking=think,
        lm_temperature=r["lm_temperature"],
        lm_cfg_scale=r["lm_cfg_scale"],
        lm_top_k=r["lm_top_k"],
        lm_top_p=r["lm_top_p"],
        lm_negative_prompt=r["lm_negative_prompt"],
        use_cot_metas=r["use_cot_metas"],
        use_cot_caption=r["use_cot_caption"],
        use_cot_language=r["use_cot_language"],
        use_constrained_decoding=True,
        enable_normalization=r["enable_normalization"],
        normalization_db=r["normalization_db"],
        fade_in_duration=r["fade_in_duration"] or 0.0,
        fade_out_duration=r["fade_out_duration"] or 0.0,
        latent_shift=r["latent_shift"],
        latent_rescale=r["latent_rescale"],
        repaint_mode=r["repaint_mode"] or "balanced",
        repaint_strength=number("repaint_strength", float, 0.5),
        retake_variance=number("retake_variance", float, 0.0),
        # An empty text is no seed; the handler reads the others (prepare_seeds).
        retake_seed=(retake_seed.strip() or None) if isinstance(retake_seed, str) else retake_seed,
        flow_edit_morph=bool(r["flow_edit_morph"]),
        flow_edit_source_caption=r["flow_edit_source_caption"] or "",
        flow_edit_source_lyrics=r["flow_edit_source_lyrics"] or "",
        flow_edit_n_min=number("flow_edit_n_min", float, 0.0),
        flow_edit_n_max=number("flow_edit_n_max", float, 1.0),
        flow_edit_n_avg=number("flow_edit_n_avg", int, 1),
    )
    seed = r["seed"]
    config = GenerationConfig(
        batch_size=r["batch_size_input"],
        allow_lm_batch=r["allow_lm_batch"],
        use_random_seed=r["random_seed_checkbox"],
        seeds=[int(s) for s in seed.split(",")] if isinstance(seed, str) and seed.strip() else None,
        lm_batch_chunk_size=r["lm_batch_chunk_size"],
        constrained_decoding_debug=r["constrained_decoding_debug"],
        audio_format=r["audio_format"],
        mp3_bitrate=r["mp3_bitrate"],
        mp3_sample_rate=r["mp3_sample_rate"],
    )
    return params, config, [warning] if warning else []


def save_song(audio: Dict[str, Any], request: Mapping[str, Any], folder: Optional[str] = None) -> Tuple[str, str, str]:
    """Write a song and its settings; returns the audio path, the settings' path and a note when it stayed a WAV."""
    key, audio_format = audio["key"], request["audio_format"]
    folder = os.path.abspath(os.path.join(folder or DEFAULT_RESULTS_DIR, f"batch_{int(time.time())}")).replace("\\", "/")
    os.makedirs(folder, exist_ok=True)
    audio_path = f"{folder}/{key}.{'wav' if audio_format == 'wav32' else audio_format}"
    note = ""
    try:
        saved = save_audio(
            audio_data=audio["tensor"], output_path=audio_path, sample_rate=audio["sample_rate"], format=audio_format,
            channels_first=True, mp3_bitrate=request["mp3_bitrate"], mp3_sample_rate=request["mp3_sample_rate"],
        )
    except AudioExportDegradedError as exc:
        # The song exists, only its export failed: the WAV already saved is kept.
        saved = exc.wav_fallback_path
        logger.warning(f"[generate] Song {key}: {exc}")
        note = f"{key}: {exc.requested_format} export unavailable ({exc}), saved as WAV"
    if saved:
        audio_path = saved.replace("\\", "/")
    settings_path = f"{folder}/{key}.json"
    with open(settings_path, "w", encoding="utf-8") as file:
        json.dump(audio["params"], file, indent=2, ensure_ascii=False)
    return audio_path, settings_path, note


# What the DiT pass left for the score and the lyric timing: the name they take, the name it has in the extra outputs.
_PASS_TENSORS = {
    "pred_latent": "pred_latents", "encoder_hidden_states": "encoder_hidden_states",
    "encoder_attention_mask": "encoder_attention_mask", "context_latents": "context_latents",
    "lyric_token_ids": "lyric_token_idss",
}


def song_tensors(extra_outputs: Mapping[str, Any], index: int) -> Optional[Dict[str, torch.Tensor]]:
    """The tensors of one song of the batch, or None when one is missing."""
    found = {name: extra_outputs.get(source) for name, source in _PASS_TENSORS.items()}
    if any(value is None for value in found.values()) or index >= found["pred_latent"].shape[0]:
        return None
    return {name: value[index:index + 1] for name, value in found.items()}


def score_text(dit_handler, llm_handler, request: Mapping[str, Any], codes: str, lm_metadata, tensors) -> str:
    """The quality score of a song, as text."""
    r = request
    return calculate_score_handler(
        llm_handler, codes, r["captions"], r["lyrics"], lm_metadata, r["bpm"], r["key_scale"], r["time_signature"],
        r["audio_duration"], r["vocal_language"], r["score_scale"], dit_handler, tensors, r["inference_steps"],
    )


def lyric_timing(dit_handler, request: Mapping[str, Any], tensors, index: int) -> Tuple[str, float]:
    """The lyrics of a song with their times (LRC), and its length; an empty text when they could not be timed."""
    logger.info(f"[auto_lrc] Starting LRC generation for sample {index + 1}")
    if tensors is None:
        logger.warning(f"[auto_lrc] Missing required extra_outputs for sample {index + 1}")
        return "", 0.0
    try:
        duration = request["audio_duration"]
        if duration is None or duration <= 0:
            duration = tensors["pred_latent"].shape[1] / 25.0
        timed = dit_handler.get_lyric_timestamp(
            **tensors, total_duration_seconds=float(duration), vocal_language=request["vocal_language"] or "en",
            inference_steps=int(request["inference_steps"]), seed=42,
        )
        if timed.get("success"):
            text = timed.get("lrc_text", "")
            logger.info(f"[auto_lrc] LRC text length for sample {index + 1}: {len(text)}")
            return text, float(duration)
    except Exception as exc:
        logger.warning(f"[auto_lrc] Failed to generate LRC for sample {index + 1}: {exc}")
    return "", 0.0


def with_processing_times(time_costs: Mapping[str, float], processing: float, score: float, lrc: float) -> Dict[str, float]:
    """The times of the generation, completed with those of the files, the score and the lyric timing."""
    costs = dict(time_costs)
    for name, seconds in (("audio_conversion_time", processing), ("auto_score_time", score), ("auto_lrc_time", lrc)):
        if seconds > 0:
            costs[name] = seconds
    if "pipeline_total_time" in costs:
        costs["pipeline_total_time"] += processing + score + lrc
    return costs


def _free_card(site: str) -> None:
    gc_utils.collect_if_card_holds(site)
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    if hasattr(torch, "mps") and hasattr(torch.mps, "empty_cache") and torch.backends.mps.is_available():
        torch.mps.empty_cache()


def _no_progress(*args, **kwargs):
    return None


def generate(dit_handler, llm_handler, request: Mapping[str, Any]) -> Dict[str, Any]:
    """Generate the songs of a request (``generation.FIELDS``) and write them; the result by name.

    ``files`` is empty when the engine made no song, and ``status`` says why. A stop once the music is made raises
    ``InterruptedError``, and the files already written are deleted.
    """
    _free_card("start of the batch")
    try:
        return _generate(dit_handler, llm_handler, dict(request))
    finally:
        _free_card("end of the batch")


def _generate(dit_handler, llm_handler, request: Dict[str, Any]) -> Dict[str, Any]:
    if get_global_gpu_config().save_memory_mode:
        # The score and the timing need tensors this mode does not keep.
        request.update(auto_score=False, auto_lrc=False)
    lm_initialized = llm_handler.llm_initialized if llm_handler else False
    request["audio_duration"], request["batch_size_input"], warnings = within_limits(
        request["audio_duration"], request["batch_size_input"], lm_initialized)
    params, config, more = generation_inputs(request)
    for message in warnings + more:
        logger.warning(f"[generate] {message}")

    made = generate_music(dit_handler, llm_handler, params=params, config=config, progress=_no_progress)
    extra = made.extra_outputs
    songs = made.audios[:MAX_SONGS] if made.success else []

    def details(costs):
        return _build_generation_info(
            lm_metadata=extra.get("lm_metadata", {}), time_costs=costs, seed_value=extra.get("seed_value", ""),
            inference_steps=request["inference_steps"], num_audios=len(made.audios) if made.success else 0,
            audio_format=request["audio_format"],
        )

    costs = extra.get("time_costs", {})
    out = {"audio_paths": [], "files": [], "generation_info": details(costs), "status": str(made.status_message or ""),
           "seed": str(extra.get("seed_value", "") or ""), "lrcs": [], "scores": []}
    if not made.success:
        return out

    started, score_time, lrc_time, notes = time.time(), 0.0, 0.0, []
    try:
        cancel.check()
        for index, audio in enumerate(songs):
            audio_path, settings_path, note = save_song(audio, request)
            logger.info(f"[generate] Audio {index + 1} path: {audio_path}")
            out["audio_paths"].append(audio_path)
            out["files"] += [audio_path, settings_path]
            notes += [note] if note else []
            cancel.check()
            score, lrc = "Done!", ""
            if request["auto_score"]:
                since = time.time()
                score = score_text(dit_handler, llm_handler, request, audio["params"].get("audio_codes", ""),
                                   extra.get("lm_metadata", {}), song_tensors(extra, index))
                score_time += time.time() - since
                cancel.check()
            if request["auto_lrc"]:
                since = time.time()
                lrc, _ = lyric_timing(dit_handler, request, song_tensors(extra, index), index)
                lrc_time += time.time() - since
                cancel.check()
            out["scores"].append(score)
            out["lrcs"].append(lrc)
    except InterruptedError:
        logger.info("[generate] Stopped by the user after the audio decoding: the song is not kept")
        for path in out["files"]:
            try:
                os.remove(path)
            except OSError as exc:
                logger.warning(f"[generate] Could not delete {path}: {exc}")
        for folder in {os.path.dirname(path) for path in out["files"]}:
            try:
                os.rmdir(folder)
            except OSError:  # something else is in it
                pass
        raise
    finally:
        if request["auto_score"] or request["auto_lrc"]:
            # They ran the DiT again after the decode: give the card back (stream mode only).
            from acestep.core.generation.handler.small_gpu_stream import give_card_back_if_active

            give_card_back_if_active()

    out["generation_info"] = details(with_processing_times(costs, time.time() - started, score_time, lrc_time))
    out["status"] = "Generation Complete (WAV). " + "; ".join(notes) if notes else "Generation Complete"
    return out
