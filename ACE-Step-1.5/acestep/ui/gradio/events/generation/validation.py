"""Input validation helpers for generation handlers.

Contains functions for clamping, parsing, and validating user inputs
such as duration limits, timesteps, and uploaded audio files.
"""

import gradio as gr
import soundfile
from typing import Any, Optional, List, Tuple

from acestep.studio_api.analysis import (  # noqa: F401  (imported from here by the page)
    clamp_duration_to_gpu_limit, contains_audio_code_tokens as _contains_audio_code_tokens,
)
from acestep.studio_api.song import read_timesteps
from acestep.ui.gradio.i18n import t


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
