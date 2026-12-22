"""What the engine understands of an audio file, for the Studio: the page's "Analyze" (``analyze_src_audio``), by name."""
import os
from typing import Any, Dict

from acestep import audio_tempo
from acestep.studio_api import tasks
from acestep.studio_api.tasks import RequestError


def check_path(path: Any) -> str:
    """The path of an existing file, or RequestError."""
    if not isinstance(path, str) or not os.path.isfile(path):
        raise RequestError(f"path: no such file: {path}")
    return path


def run_analysis(dit_handler, llm_handler, path: str) -> Dict[str, Any]:
    """The style, lyrics, tempo... of a song; ``understood`` is False when only a status came back (no language model...).

    The tempo is measured in the audio (``audio_tempo``), the model's being a guess.
    """
    from acestep.ui.gradio.events.generation.llm_analysis_actions import analyze_src_audio

    with tasks.engine_lock:
        # The first value, the audio codes, is of no use to the Studio.
        _, status, caption, lyrics, bpm, duration, key, language, signature, understood = analyze_src_audio(
            dit_handler, llm_handler, path, False)
    if understood:
        bpm = audio_tempo.bpm_of(path, bpm)
    return {
        "understood": bool(understood), "status": str(status or ""), "caption": caption or "", "lyrics": lyrics or "",
        "bpm": bpm, "duration": duration, "key_scale": key or "", "language": language or "",
        "time_signature": str(signature or ""),
    }
