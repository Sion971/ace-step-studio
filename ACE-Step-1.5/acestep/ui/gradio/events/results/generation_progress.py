"""Core audio generation with progressive UI yields.

Contains the main ``generate_with_progress`` generator that drives the
Gradio generate button: validates GPU limits, calls the inference
pipeline, saves audio files, and optionally runs auto-scoring and
auto-LRC in a single streaming pass.
"""
import time as time_module

import gradio as gr
import torch
from loguru import logger

from acestep.gpu_config import get_global_gpu_config
from acestep.inference import generate_music
from acestep.studio_api import song
from acestep.ui.gradio.i18n import t
from acestep.ui.gradio.events.results.generation_info import (
    DEFAULT_RESULTS_DIR,
    _build_generation_info,
)
from acestep.ui.gradio.events.results.audio_playback_updates import (
    build_audio_slot_update,
)
from acestep.ui.gradio.events.results.lrc_utils import lrc_to_vtt_file


def generate_with_progress(
    dit_handler, llm_handler,
    captions, lyrics, bpm, key_scale, time_signature, vocal_language,
    inference_steps, guidance_scale, random_seed_checkbox, seed,
    reference_audio, audio_duration, batch_size_input, src_audio,
    text2music_audio_code_string, repainting_start, repainting_end,
    instruction_display_gen, audio_cover_strength, cover_noise_strength, task_type,
    no_fsq, use_adg, cfg_interval_start, cfg_interval_end, shift, infer_method,
    sampler_mode, scheduler_type, velocity_norm_threshold, velocity_ema_factor,
    dcw_enabled, dcw_mode, dcw_scaler, dcw_high_scaler, dcw_wavelet,
    custom_timesteps, audio_format, mp3_bitrate, mp3_sample_rate, lm_temperature,
    think_checkbox, lm_cfg_scale, lm_top_k, lm_top_p, lm_negative_prompt,
    use_cot_metas, use_cot_caption, use_cot_language, is_format_caption,
    constrained_decoding_debug,
    allow_lm_batch,
    auto_score,
    auto_lrc,
    score_scale,
    lm_batch_chunk_size,
    enable_normalization,
    normalization_db,
    fade_in_duration,
    fade_out_duration,
    latent_shift,
    latent_rescale,
    repaint_mode,
    repaint_strength,
    retake_variance=0.0,
    retake_seed="",
    flow_edit_morph=False,
    flow_edit_source_caption="",
    flow_edit_source_lyrics="",
    flow_edit_n_min=0.0,
    flow_edit_n_max=1.0,
    flow_edit_n_avg=1,
    progress=gr.Progress(track_tqdm=True),
):
    """Generate audio with progress tracking.

    This is a Gradio generator that yields partial UI updates as each
    sample is processed, enabling progressive display of results.

    Yields:
        Tuple of Gradio component updates for the 52-output generate event.
    """
    request = dict(locals())  # the button's values by name, as the Studio sends them
    lm_initialized = llm_handler.llm_initialized if llm_handler else False

    # Save-memory mode: force-disable features that require intermediate tensors
    if get_global_gpu_config().save_memory_mode:
        auto_score = False
        auto_lrc = False

    audio_duration, batch_size_input, warnings = song.within_limits(audio_duration, batch_size_input, lm_initialized)
    request.update(audio_duration=audio_duration, batch_size_input=batch_size_input)

    # Skip Phase 1 metas COT if sample is already formatted
    if is_format_caption and use_cot_metas:
        request["use_cot_metas"] = False
        logger.info("[generate_with_progress] Skipping Phase 1 metas COT: is_format_caption=True")
        gr.Info(t("messages.skipping_metas_cot"))

    gen_params, gen_config, more_warnings = song.generation_inputs(request)
    for message in warnings + more_warnings:
        gr.Warning(message)

    result = generate_music(dit_handler, llm_handler, params=gen_params, config=gen_config, progress=progress)

    audio_outputs = [None] * 8
    all_audio_paths: list = []
    final_codes_list = [""] * 8
    final_scores_list = [""] * 8
    final_lrcs_list = [""] * 8
    final_subtitles_list = [None] * 8

    seed_value_for_ui = result.extra_outputs.get("seed_value", "")
    lm_generated_metadata = result.extra_outputs.get("lm_metadata", {})
    time_costs = result.extra_outputs.get("time_costs", {}).copy()

    audio_conversion_start_time = time_module.time()
    total_auto_score_time = 0.0
    total_auto_lrc_time = 0.0

    generation_info = _build_generation_info(
        lm_metadata=lm_generated_metadata,
        time_costs=time_costs,
        seed_value=seed_value_for_ui,
        inference_steps=inference_steps,
        num_audios=len(result.audios) if result.success else 0,
        audio_format=audio_format,
    )

    if not result.success:
        yield (
            (None,) * 8
            + (None, generation_info, result.status_message, gr.skip())
            + (gr.skip(),) * 8  # scores
            + (gr.skip(),) * 8  # codes_display
            + (gr.skip(),) * 8  # details_accordion
            + (gr.skip(),) * 8  # lrc_display
            + (None, is_format_caption, None, None)
        )
        return

    audios = result.audios
    progress(0.99, "Preparing audio files...")

    # Clear all scores/codes/lrc displays
    clear_scores = [gr.update(value="", visible=True) for _ in range(8)]
    clear_codes = [gr.update(value="", visible=True) for _ in range(8)]
    clear_lrcs = [gr.update(value="", visible=True) for _ in range(8)]
    clear_accordions = [gr.skip() for _ in range(8)]
    # Keep existing players mounted during generation to avoid browser volume reset.
    dump_audio = [gr.skip()] * 8

    yield (
        *dump_audio,
        None, generation_info, "Preparing generation...", gr.skip(),
        *clear_scores, *clear_codes, *clear_accordions, *clear_lrcs,
        lm_generated_metadata, is_format_caption, None, None,
    )
    time_module.sleep(0.1)

    export_warnings = []
    for i in range(8):
        if i >= len(audios):
            continue

        audio_params = audios[i]["params"]
        audio_path, json_path, note = song.save_song(audios[i], request, DEFAULT_RESULTS_DIR)
        if note:
            export_warnings.append(note)

        audio_outputs[i] = audio_path
        all_audio_paths.append(audio_path)
        all_audio_paths.append(json_path)

        code_str = audio_params.get("audio_codes", "")
        final_codes_list[i] = code_str

        scores_ui_updates = [gr.skip() for _ in range(8)]
        score_str = "Done!"

        if auto_score:
            auto_score_start = time_module.time()
            score_str = song.score_text(
                dit_handler, llm_handler, request, code_str, lm_generated_metadata,
                song.song_tensors(result.extra_outputs, i),
            )
            total_auto_score_time += time_module.time() - auto_score_start

        scores_ui_updates[i] = score_str
        final_scores_list[i] = score_str

        if auto_lrc:
            auto_lrc_start = time_module.time()
            tensors = song.song_tensors(result.extra_outputs, i)
            final_lrcs_list[i], lrc_duration = song.lyric_timing(dit_handler, request, tensors, i)
            if final_lrcs_list[i]:
                final_subtitles_list[i] = lrc_to_vtt_file(final_lrcs_list[i], total_duration=lrc_duration)
            total_auto_lrc_time += time_module.time() - auto_lrc_start

        # STEP 1: yield audio + clear LRC
        cur_audio = [gr.skip()] * 8
        cur_audio[i] = build_audio_slot_update(gr, audio_path)
        cur_codes = [gr.skip()] * 8
        cur_codes[i] = gr.update(value=code_str, visible=True)
        cur_accordions = [gr.skip()] * 8
        lrc_clear = [gr.skip()] * 8
        lrc_clear[i] = gr.update(value="", visible=True)

        yield (
            *cur_audio,
            all_audio_paths, generation_info, f"Encoding & Ready: {i + 1}/{len(audios)}", seed_value_for_ui,
            *scores_ui_updates, *cur_codes, *cur_accordions, *lrc_clear,
            lm_generated_metadata, is_format_caption, None, None,
        )
        time_module.sleep(0.05)

        # STEP 2: set actual LRC (triggers .change() for subtitles)
        if final_lrcs_list[i]:
            skip8 = [gr.skip()] * 8
            lrc_set = [gr.skip()] * 8
            lrc_set[i] = gr.update(value=final_lrcs_list[i], visible=True)
            yield (
                *skip8,
                gr.skip(), gr.skip(), gr.skip(), gr.skip(),
                *skip8, *skip8, *skip8, *lrc_set,
                gr.skip(), gr.skip(), None, None,
            )

        time_module.sleep(0.05)

    if auto_score or auto_lrc:
        # The score and the lyric timestamps ran the DiT again after the decode: give the card back (stream mode only).
        from acestep.core.generation.handler.small_gpu_stream import give_card_back_if_active
        give_card_back_if_active()

    # Final timing
    time_costs = song.with_processing_times(
        time_costs, time_module.time() - audio_conversion_start_time, total_auto_score_time, total_auto_lrc_time)

    generation_info = _build_generation_info(
        lm_metadata=lm_generated_metadata,
        time_costs=time_costs,
        seed_value=seed_value_for_ui,
        inference_steps=inference_steps,
        num_audios=len(result.audios),
        audio_format=audio_format,
    )

    audio_playback_updates = []
    for idx in range(8):
        path = audio_outputs[idx]
        if path:
            audio_playback_updates.append(build_audio_slot_update(gr, path))
            logger.info(f"[generate_with_progress] Audio {idx + 1} path: {path}")
        else:
            audio_playback_updates.append(build_audio_slot_update(gr, None))

    final_codes_display = [gr.skip()] * 8
    final_accordions = [gr.skip()] * 8

    extra_to_store = {**result.extra_outputs, "lrcs": final_lrcs_list, "subtitles": final_subtitles_list}
    for k, v in extra_to_store.items():
        if isinstance(v, torch.Tensor) and v.is_cuda:
            extra_to_store[k] = v.cpu()

    if export_warnings:
        final_status = "Generation Complete (WAV). " + "; ".join(export_warnings)
    else:
        final_status = "Generation Complete"

    yield (
        *audio_playback_updates,
        all_audio_paths, generation_info, final_status, seed_value_for_ui,
        *final_scores_list, *final_codes_display, *final_accordions, *final_lrcs_list,
        lm_generated_metadata, is_format_caption,
        extra_to_store,
        final_codes_list,
    )
