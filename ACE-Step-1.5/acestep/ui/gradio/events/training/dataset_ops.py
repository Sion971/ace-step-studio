"""Dataset operations for the training UI.

Scanning a directory, and the updates of the page around the actions of
``acestep.training.dataset_actions``.
"""

from typing import Any, Optional, Tuple

import gradio as gr

from acestep.training import dataset_actions
from acestep.training.dataset_actions import get_sample_preview, save_sample_edit, update_settings  # noqa: F401
from acestep.training.dataset_builder import DatasetBuilder
from .training_utils import _safe_slider


def scan_directory(
    audio_dir: str,
    dataset_name: str,
    custom_tag: str,
    tag_position: str,
    all_instrumental: bool,
    builder_state: Optional[DatasetBuilder],
) -> Tuple[Any, str, Any, DatasetBuilder]:
    """Scan a directory for audio files.

    Returns:
        Tuple of (table_data, status, slider_update, builder_state).
    """
    if not audio_dir or not audio_dir.strip():
        return [], "❌ Please enter a directory path", _safe_slider(0, value=0, visible=False), builder_state

    builder = builder_state if builder_state else DatasetBuilder()

    builder.metadata.name = dataset_name
    builder.metadata.custom_tag = custom_tag
    builder.metadata.tag_position = tag_position
    builder.metadata.all_instrumental = all_instrumental

    samples, status = builder.scan_directory(audio_dir.strip())

    if not samples:
        return [], status, _safe_slider(0, value=0, visible=False), builder

    builder.set_all_instrumental(all_instrumental)
    if custom_tag:
        builder.set_custom_tag(custom_tag, tag_position)

    table_data = builder.get_samples_dataframe_data()
    slider_max = max(0, len(samples) - 1)

    return table_data, status, _safe_slider(slider_max, value=0, visible=len(samples) > 1), builder


def auto_label_all(*args, **kwargs):
    """``dataset_actions.auto_label_all``, its table and status as updates of the page."""
    table_data, status, builder_state = dataset_actions.auto_label_all(*args, **kwargs)
    return gr.update(value=table_data), gr.update(value=status), builder_state


def save_dataset(save_path: str, dataset_name: str, builder_state: Optional[DatasetBuilder]) -> Tuple[str, Any]:
    """``dataset_actions.save_dataset``, the path as an update of the page."""
    status, path = dataset_actions.save_dataset(save_path, dataset_name, builder_state)
    return status, gr.update() if path is None else gr.update(value=path)
