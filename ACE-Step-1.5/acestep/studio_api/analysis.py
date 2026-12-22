"""What the engine understands of an audio file, without Gradio. The page's "Analyze" button calls ``understand_audio``."""
import os
import re
from typing import Any, Dict, Optional, Tuple

from acestep import audio_tempo
from acestep.gpu_config import get_global_gpu_config
from acestep.inference import understand_music
from acestep.studio_api import tasks
from acestep.studio_api.tasks import RequestError
from acestep.ui.gradio.i18n import t


def check_path(path: Any) -> str:
    """The path of an existing file, or RequestError."""
    if not isinstance(path, str) or not os.path.isfile(path):
        raise RequestError(f"path: no such file: {path}")
    return path


def clamp_duration_to_gpu_limit(duration_value: Optional[float], llm_handler=None) -> Optional[float]:
    """Clamp duration value to GPU memory limit.

    Args:
        duration_value: Duration in seconds (can be None or -1 for no limit).
        llm_handler: LLM handler instance (to check if LM is initialized).

    Returns:
        Clamped duration value, or original value if within limits.
    """
    if duration_value is None or duration_value <= 0:
        return duration_value

    gpu_config = get_global_gpu_config()
    lm_initialized = llm_handler.llm_initialized if llm_handler else False
    max_duration = gpu_config.max_duration_with_lm if lm_initialized else gpu_config.max_duration_without_lm

    if duration_value > max_duration:
        return float(max_duration)

    return duration_value


def contains_audio_code_tokens(codes_string: str) -> bool:
    """Return True when a string contains at least one serialized audio-code token."""
    if not isinstance(codes_string, str):
        return False
    return bool(re.search(r"<\|audio_code_\d+\|>", codes_string))


def _nothing(codes: str = "", status: str = "") -> tuple:
    return codes, status, "", "", None, None, "", "", "", False


def understand_audio(dit_handler, llm_handler, src_audio, constrained_decoding_debug: bool = False) -> Tuple[tuple, str]:
    """What the models hear in a song, and the warning to show if any.

    The first is (audio codes, status, caption, lyrics, bpm, duration, key, language, time signature, understood).
    """
    if not src_audio:
        return _nothing(), t("messages.no_source_audio")
    if dit_handler.model is None:
        return _nothing(), t("messages.model_not_initialized")
    try:
        codes = dit_handler.convert_src_audio_to_codes(src_audio)
    except Exception as exc:
        return _nothing(), t("messages.audio_conversion_failed", error=str(exc))
    if not codes or not contains_audio_code_tokens(codes):
        message = t("messages.no_audio_codes_generated")
        return _nothing(codes or "", message), message
    if not llm_handler.llm_initialized:
        return _nothing(codes, t("messages.codes_ready_no_lm")), ""
    heard = understand_music(llm_handler=llm_handler, audio_codes=codes, use_constrained_decoding=True,
                             constrained_decoding_debug=constrained_decoding_debug)
    if not heard.success:
        return _nothing(codes, heard.status_message), ""
    return (codes, heard.status_message, heard.caption, heard.lyrics, heard.bpm,
            clamp_duration_to_gpu_limit(heard.duration, llm_handler), heard.keyscale, heard.language, heard.timesignature,
            True), ""


def run_analysis(dit_handler, llm_handler, path: str) -> Dict[str, Any]:
    """The style, lyrics, tempo... of a song; ``understood`` is False when only a status came back (no language model...).

    The tempo is measured in the audio (``audio_tempo``), the model's being a guess.
    """
    with tasks.engine_lock:
        # The first value, the audio codes, is of no use to the Studio.
        values, warning = understand_audio(dit_handler, llm_handler, path)
    _, status, caption, lyrics, bpm, duration, key, language, signature, understood = values
    if understood:
        bpm = audio_tempo.bpm_of(path, bpm)
    return {
        "understood": bool(understood), "status": str(status or warning or ""), "caption": caption or "", "lyrics": lyrics or "",
        "bpm": bpm, "duration": duration, "key_scale": key or "", "language": language or "",
        "time_signature": str(signature or ""),
    }
