import random
from typing import List, Set

from .models import AudioSample

# What the training takes of a song, in seconds.
MAX_TRAINING_SECONDS = 240.0


def length_heard(told: float, heard: float) -> float:
    """The length written in the prompt: the one of the dataset, unless it is unknown or longer than what was read."""
    return told if told and told <= heard + 1 else round(heard)


def select_genre_indices(samples: List[AudioSample], genre_ratio: int) -> Set[int]:
    """Select indices that should use genre, based on ratio."""
    num_genre_samples = int(len(samples) * genre_ratio / 100)
    random.seed(42)
    all_indices = list(range(len(samples)))
    random.shuffle(all_indices)
    return set(all_indices[:num_genre_samples])


def build_metas_str(sample: AudioSample) -> str:
    """Construct metadata string for text prompt."""
    return (
        f"- bpm: {sample.bpm if sample.bpm else 'N/A'}\n"
        f"- timesignature: {sample.timesignature if sample.timesignature else 'N/A'}\n"
        f"- keyscale: {sample.keyscale if sample.keyscale else 'N/A'}\n"
        f"- duration: {sample.duration} seconds\n"
    )
