"""Input validation helpers for generation handlers.

Contains functions for clamping, parsing, and validating user inputs
such as duration limits, timesteps, and uploaded audio files.
"""

import re
import gradio as gr
import soundfile
from typing import Any, Optional, List, Tuple

from acestep.gpu_config import get_global_gpu_config
from acestep.studio_api.song import read_timesteps
from acestep.ui.gradio.i18n import t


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


def parse_and_validate_timesteps(
    timesteps_str: str,
    inference_steps: int,
) -> Tuple[Optional[List[float]], bool, str]:
    """Parse timesteps string and validate.

    Args:
        timesteps_str: Comma-separated timesteps string.
        inference_steps: Expected number of inference steps.

    Returns:
        Tuple of (parsed_timesteps, has_warning, warning_message).
    """
    timesteps, message, warning = read_timesteps(timesteps_str, inference_steps)
    if warning:
        gr.Warning(warning)
    return timesteps, bool(warning), message


def _has_reference_audio(reference_audio) -> bool:
    """True if *reference_audio* has a usable value."""
    if reference_audio is None:
        return False
    if isinstance(reference_audio, str):
        return bool(reference_audio.strip())
    if isinstance(reference_audio, (list, tuple)) and reference_audio:
        return bool(reference_audio[0])
    return False


def _extract_audio_path(audio_value: Any) -> Optional[str]:
    """Extract normalized audio path from common Gradio audio input forms.

    Returns:
        Optional[str]: normalized file path or ``None``.
    """
    if audio_value is None:
        return None
    if isinstance(audio_value, str):
        return audio_value.strip() or None
    if isinstance(audio_value, (list, tuple)) and audio_value:
        first = audio_value[0]
        if isinstance(first, str):
            return first.strip() or None
    return None


def validate_uploaded_audio_file(audio_value: Any, audio_role: str = "reference") -> Any:
    """Validate uploaded audio and show a toast for invalid/unsupported files.

    Args:
        audio_value: Gradio Audio component value.
        audio_role: User-facing label context.

    Returns:
        ``gr.skip()`` for valid files, or ``gr.update(value=None)`` to clear.
    """
    audio_path = _extract_audio_path(audio_value)
    if not audio_path:
        return gr.skip()

    try:
        soundfile.info(audio_path)
        return gr.skip()
    except (OSError, RuntimeError, ValueError):
        # ``soundfile`` (libsndfile) has spotty mp3 support and refuses
        # files torchaudio / process_src_audio handle fine.  Issuing a
        # silent ``gr.update(value=None)`` here previously cleared the
        # user's upload while leaving the waveform visible (cached by
        # the player) — the user clicked Generate and got
        # "src_audio=None" with no obvious cause.  Preserve the value;
        # the backend's own decode path will surface a clearer error
        # if the file is genuinely unreadable.
        return gr.skip()


def _contains_audio_code_tokens(codes_string: str) -> bool:
    """Return True when a string contains at least one serialized audio-code token."""
    if not isinstance(codes_string, str):
        return False
    return bool(re.search(r"<\|audio_code_\d+\|>", codes_string))
