"""The user's stop, heard at every stage of a song.

``POST /v1/cancel`` used to set a flag on the DiT only, which the diffusion alone reads: a stop during the language model's
plan waited for the end of the plan, and one during the audio decoding or the saving changed nothing, the song came out.
``check()`` stands in the loops and between the stages; it raises ``InterruptedError`` as the diffusion does.

The request holds for the song in progress and for its thread: it is forgotten when the song ends, and work done beside
(lyrics being formatted, an analysis) never sees it.
"""
import threading
from contextlib import contextmanager

_lock = threading.Lock()
_song_thread = None
_requested = False


@contextmanager
def song():
    """Around the making of a song, on the thread that makes it."""
    global _song_thread, _requested
    with _lock:
        _song_thread, _requested = threading.get_ident(), False
    try:
        yield
    finally:
        with _lock:
            _song_thread, _requested = None, False


def request() -> bool:
    """Ask the song in progress to stop; False when there is none."""
    global _requested
    with _lock:
        if _song_thread is None:
            return False
        _requested = True
        return True


def requested() -> bool:
    """True on the thread of a song that was asked to stop."""
    return _requested and _song_thread == threading.get_ident()


def check() -> None:
    """Stop here if the user asked for it."""
    if requested():
        raise InterruptedError("Generation cancelled")
