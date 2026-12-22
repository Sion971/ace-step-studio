"""PMI-based quality scoring and per-sample score selection.

Provides handlers for computing PMI quality scores and DiT alignment
scores on generated audio samples.
"""
import gradio as gr

from acestep.core.scoring.song_score import calculate_score_handler


def calculate_score_handler_with_selection(
    dit_handler,
    llm_handler,
    sample_idx,
    score_scale,
    current_batch_index,
    batch_queue,
):
    """Calculate quality score for a specific sample from batch queue data.

    Reads all parameters from the historical batch rather than current UI
    values, ensuring scores reflect the actual generation settings.

    Args:
        dit_handler: DiT handler instance.
        llm_handler: LLM handler instance.
        sample_idx: 1-based sample index (1-8).
        score_scale: Sensitivity scale parameter.
        current_batch_index: Current batch index.
        batch_queue: Batch queue dict.

    Returns:
        Tuple of ``(score_display_update, accordion_update, batch_queue)``.
    """
    if current_batch_index not in batch_queue:
        return gr.skip(), gr.skip(), batch_queue

    batch_data = batch_queue[current_batch_index]
    params = batch_data.get("generation_params", {})

    caption = params.get("captions", "")
    lyrics = params.get("lyrics", "")
    bpm = params.get("bpm")
    key_scale = params.get("key_scale", "")
    time_signature = params.get("time_signature", "")
    audio_duration = params.get("audio_duration", -1)
    vocal_language = params.get("vocal_language", "")
    inference_steps = params.get("inference_steps", 8)
    lm_metadata = batch_data.get("lm_generated_metadata", None)

    stored_codes = batch_data.get("codes", "")
    stored_allow_lm_batch = batch_data.get("allow_lm_batch", False)

    audio_codes_str = ""
    if stored_allow_lm_batch and isinstance(stored_codes, list):
        if 0 <= sample_idx - 1 < len(stored_codes):
            code_item = stored_codes[sample_idx - 1]
            audio_codes_str = code_item if isinstance(code_item, str) else ""
    else:
        audio_codes_str = stored_codes if isinstance(stored_codes, str) else ""

    # Extract tensor data for alignment scoring
    extra_tensor_data = None
    extra_outputs = batch_data.get("extra_outputs", {})
    if extra_outputs and dit_handler:
        pred_latents = extra_outputs.get("pred_latents")
        if pred_latents is not None:
            idx0 = sample_idx - 1
            if 0 <= idx0 < pred_latents.shape[0]:
                try:
                    extra_tensor_data = {
                        "pred_latent": pred_latents[idx0:idx0 + 1],
                        "encoder_hidden_states": extra_outputs.get("encoder_hidden_states")[idx0:idx0 + 1],
                        "encoder_attention_mask": extra_outputs.get("encoder_attention_mask")[idx0:idx0 + 1],
                        "context_latents": extra_outputs.get("context_latents")[idx0:idx0 + 1],
                        "lyric_token_ids": extra_outputs.get("lyric_token_idss")[idx0:idx0 + 1],
                    }
                    if any(v is None for v in extra_tensor_data.values()):
                        extra_tensor_data = None
                except Exception as e:
                    print(f"Error slicing tensor data for score: {e}")
                    extra_tensor_data = None

    try:
        score_display = calculate_score_handler(
            llm_handler, audio_codes_str, caption, lyrics, lm_metadata,
            bpm, key_scale, time_signature, audio_duration, vocal_language,
            score_scale, dit_handler, extra_tensor_data, inference_steps,
        )
    finally:
        from acestep.core.generation.handler.small_gpu_stream import give_card_back_if_active
        give_card_back_if_active()

    if current_batch_index in batch_queue:
        if "scores" not in batch_queue[current_batch_index]:
            batch_queue[current_batch_index]["scores"] = [""] * 8
        batch_queue[current_batch_index]["scores"][sample_idx - 1] = score_display

    return (
        gr.update(value=score_display, visible=True),
        gr.skip(),
        batch_queue,
    )
