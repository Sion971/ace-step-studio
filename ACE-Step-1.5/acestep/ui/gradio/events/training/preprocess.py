"""Preprocessing and dataset loading for the training UI: the page's updates around ``acestep.training.dataset_actions``."""

from typing import Optional

import gradio as gr

from acestep.training.dataset_actions import (  # noqa: F401
    get_sample_preview, load_dataset_file, load_training_dataset, preprocess_dataset,
)
from acestep.training.dataset_builder import DatasetBuilder
from .training_utils import _safe_slider


def load_existing_dataset_for_preprocess(
    dataset_path: str,
    builder_state: Optional[DatasetBuilder],
):
    """Load an existing dataset JSON file for preprocessing.

    This allows users to load a previously saved dataset and proceed to
    preprocessing without having to re-scan and re-label.

    Returns:
        Tuple of (status, table_data, slider_update, builder_state,
                  audio_path, filename, caption, genre, prompt_override,
                  lyrics, bpm, keyscale, timesig, duration, language,
                  instrumental, raw_lyrics, has_raw,
                  name_update, tag_update, pos_update, instr_update,
                  ratio_update).
    """
    status, builder = load_dataset_file(dataset_path)
    samples = builder.samples if builder else []
    if samples:
        meta = builder.metadata
        updates = tuple(gr.update(value=value) for value in (
            meta.name, meta.custom_tag, meta.tag_position, meta.all_instrumental, meta.genre_ratio))
        table, slider = builder.get_samples_dataframe_data(), _safe_slider(len(samples) - 1, value=0, visible=len(samples) > 1)
    else:
        updates, table, slider = (gr.update(),) * 5, [], _safe_slider(0, value=0, visible=False)
    return (status, table, slider, builder_state if builder is None else builder) + get_sample_preview(0, builder) + updates
