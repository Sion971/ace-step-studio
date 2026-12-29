"""The tempo of a song, measured in its audio.

The language model gives a tempo when it describes a song, but it is a guess: 300 (the top of what it may answer) for one
described at 76, 199 for a gentle ballad. Here the tempo is read from the sound: the attacks (sudden rises of level) in the
bass, the middle and the treble, and the interval at which they come back.
"""
import math
from typing import Any, NamedTuple, Optional

import numpy as np
import soundfile as sf
from loguru import logger
from scipy import signal

from acestep.constants import BPM_MAX, BPM_MIN

RATE = 22050
HOP = 256
FFT = 1024
FRAMES_PER_SEC = RATE / HOP
MAX_SECONDS = 240
MIN_SECONDS = 8
# The song is read and cut into frequencies piece by piece, always in the same memory. In one go it asked for about 500 MB of new
# memory, which a system short of RAM hands over slowly: up to 13 s for 1 s of work (RTX 5060 machine, 2026-12-29).
PIECE_SECONDS = 10
PIECE_FRAMES = 512
WINDOW_SECONDS = 12  # the regularity is read in windows this long, so that a tempo drifting a little is still found

SEARCHED = np.geomspace(40, 240, 1000)
# Between a tempo and its double, the one nearer to what people tap: 120, loosely (one octave of standard deviation).
USUAL_BPM, USUAL_OCTAVES = 120.0, 1.0
# Below, the attacks do not come back regularly. On 14 recordings: read speech up to 0.10, pieces played with a free tempo
# up to 0.07, songs with a pulse from 0.12.
MIN_REGULARITY = 0.11

# Outside of this range a guess of the language model settles nothing: it wrote 40 for a song at 80, 199 for one at 100.
TRUSTED_GUESSES = (55, 185)


class Tempo(NamedTuple):
    """A tempo and how regularly the attacks follow it (0 to 1)."""

    bpm: float
    regularity: float


def _attacks(mono: np.ndarray) -> np.ndarray:
    """What each instant brings that is new, in the bass, the middle and the treble (3 rows)."""
    freqs = np.fft.rfftfreq(FFT, 1 / RATE)
    edges = np.geomspace(40, 10000, 25)
    inside = [(freqs >= low) & (freqs < high) for low, high in zip(edges[:-1], edges[1:])]
    inside = [bins if bins.any() else np.arange(len(freqs)) == np.argmin(np.abs(freqs - low)) for bins, low in zip(inside, edges)]
    frames = 1 + (len(mono) - FFT) // HOP
    pieces = []
    for first in range(0, frames, PIECE_FRAMES):
        last = min(first + PIECE_FRAMES, frames) - 1
        part = mono[first * HOP:last * HOP + FFT]
        power = np.abs(signal.stft(part, RATE, nperseg=FFT, noverlap=FFT - HOP, boundary=None, padded=False)[2]) ** 2
        pieces.append(np.stack([power[bins].sum(0) for bins in inside]))
    level = 10 * np.log10(np.concatenate(pieces, axis=1) + 1e-10)
    level = np.maximum(level, level.max() - 70)
    rise = np.maximum(0, level[:, 2:] - level[:, :-2])
    around = np.hanning(int(FRAMES_PER_SEC) | 1)
    around /= around.sum()
    rows = [part.mean(0) for part in (rise[:6], rise[6:15], rise[15:])]
    return np.stack([np.maximum(0, row - signal.fftconvolve(row, around, "same")) for row in rows])


def _regularity(attacks: np.ndarray) -> np.ndarray:
    """How much the attacks look like themselves after each delay (in frames), averaged over the windows."""
    size = min(attacks.shape[1], int(WINDOW_SECONDS * FRAMES_PER_SEC))
    total, count = np.zeros(size), 0
    for start in range(0, attacks.shape[1] - size + 1, max(1, size // 2)):
        part = attacks[:, start:start + size]
        part = part - part.mean(1, keepdims=True)
        energy = (part ** 2).sum()
        if energy > 0:
            total += np.fft.irfft(np.abs(np.fft.rfft(part, 2 * size)) ** 2)[:, :size].sum(0) / energy
            count += 1
    # A longer delay leaves less of the window to compare: put back on the same scale.
    return total / max(count, 1) / (1 - 0.999 * np.arange(size) / size)


def _sharpen(attacks: np.ndarray, bpm: float) -> float:
    """The exact tempo within 3 % of ``bpm``: over the whole song a small error adds up, so it shows."""
    x = attacks.sum(0)
    x = (x - x.mean()) * np.hanning(len(x))
    times = np.arange(len(x)) / FRAMES_PER_SEC
    near = np.linspace(bpm * 0.97, bpm * 1.03, 121)
    strength = np.array([sum(abs(np.exp(-2j * np.pi * bps * k * times) @ x) for k in (1, 2, 4)) for bps in near / 60])
    return float(near[int(strength.argmax())])


def measure(mono: np.ndarray) -> Optional[Tempo]:
    """The tempo of a mono signal at ``RATE``, or None when it has no steady pulse."""
    mono = np.asarray(mono, dtype=np.float32)[: MAX_SECONDS * RATE]
    if len(mono) < MIN_SECONDS * RATE or not np.any(mono):
        return None
    attacks = _attacks(mono)
    regularity = _regularity(attacks)
    beat = 60 * FRAMES_PER_SEC / SEARCHED
    after = [np.interp(beat * beats, np.arange(len(regularity)), regularity) for beats in (1, 2, 3, 4)]
    # The third beat counts half: it is not a strong one in most songs.
    pulse = np.maximum(0, (after[0] + after[1] + 0.5 * after[2] + after[3]) / 3.5)
    best = int((pulse * np.exp(-0.5 * (np.log2(SEARCHED / USUAL_BPM) / USUAL_OCTAVES) ** 2)).argmax())
    if pulse[best] < MIN_REGULARITY:
        return None
    return Tempo(_sharpen(attacks, float(SEARCHED[best])), float(pulse[best]))


def _resampled(file: sf.SoundFile) -> np.ndarray:
    """The start of an open file, mono at ``RATE``: the same samples as when it is resampled whole."""
    common = math.gcd(file.samplerate, RATE)
    up, down = RATE // common, file.samplerate // common
    # What the filter needs on each side of a piece. Every length is a multiple of ``down``, so that the pieces fall on whole samples.
    margin = down * math.ceil((10 * max(up, down) / up + 1) / down)
    piece = down * max(1, PIECE_SECONDS * file.samplerate // down)
    left = MAX_SECONDS * file.samplerate
    before = np.zeros(0, np.float32)  # already used, kept for the filter
    ahead = np.zeros(0, np.float32)  # read, not used yet
    done = []
    while True:
        wanted = min(left, piece + margin - len(ahead))
        read = file.read(wanted, dtype="float32", always_2d=True).mean(1) if wanted > 0 else np.zeros(0, np.float32)
        left = left - len(read) if len(read) == wanted else 0
        ahead = np.concatenate([ahead, read])
        is_last = len(ahead) <= piece
        used = len(ahead) if is_last else piece
        sound = signal.resample_poly(np.concatenate([before, ahead]), up, down)
        skipped = len(before) // down * up
        done.append(sound[skipped:] if is_last else sound[skipped:skipped + piece // down * up])
        if is_last:
            return np.concatenate(done)
        before, ahead = ahead[used - margin:used], ahead[used:]


def _read_mono(path: str) -> np.ndarray:
    """The start of an audio file, mono at ``RATE``. soundfile reads wav, flac, ogg and mp3 with nothing else installed;
    the engine's reader (torchcodec or ffmpeg) takes the others."""
    try:
        with sf.SoundFile(path) as file:
            return _resampled(file)
    except Exception:
        from acestep.training.dataset_builder_modules.preprocess_audio import load_audio_stereo

        return load_audio_stereo(path, RATE, MAX_SECONDS)[0].mean(0).cpu().numpy()


def measure_file(path: str) -> Optional[Tempo]:
    """The tempo of an audio file; None when it cannot be read or has no steady pulse."""
    try:
        return measure(_read_mono(path))
    except Exception as exc:
        logger.warning(f"[tempo] not measured, {path}: {exc}")
        return None


def choose_bpm(measured: Optional[Tempo], guess: Any) -> Optional[int]:
    """The tempo to keep. The measure wins; the model's guess only says whether to take its half, its double, or
    its triple (the bars of a fast waltz).

    Without a measure the guess stays, except at the ends of its range, where it means "I do not know".
    """
    try:
        guess = float(guess)
    except (TypeError, ValueError):
        guess = 0.0
    if measured is None:
        return round(guess) if BPM_MIN < guess < BPM_MAX else None
    if TRUSTED_GUESSES[0] <= guess <= TRUSTED_GUESSES[1]:
        for other in (measured.bpm / 2, measured.bpm * 2, measured.bpm * 3):
            if abs(guess / other - 1) < 0.04:
                return round(other)
    return round(measured.bpm)


def bpm_of(path: str, guess: Any) -> Optional[int]:
    """The tempo of a file, ``guess`` being the language model's."""
    measured = measure_file(path)
    bpm = choose_bpm(measured, guess)
    seen = f"{measured.bpm:.1f} (regularity {measured.regularity:.2f})" if measured else "no steady pulse"
    logger.info(f"[tempo] measured {seen}, language model {guess}, kept {bpm}")
    return bpm
