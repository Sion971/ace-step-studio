"""The training dataset the Studio works on: loaded, edited, labelled, saved and preprocessed by
``acestep.training.dataset_actions``.

The page kept it in the browser session of the Studio's client: a model change opened a new session, and the labels not saved
yet were lost. Here the engine holds it, one for the Studio, until another one is loaded or the engine stops.
"""
import os
import threading
from typing import Any, Dict, Optional

from acestep.studio_api import tasks
from acestep.training import dataset_actions

# The table of the page (ui/gradio/interfaces/training_dataset_tab_scan_settings.py), read by header in the Studio.
TABLE_HEADERS = ["#", "Filename", "Duration", "Lyrics", "Labeled", "BPM", "Key", "Caption"]
_SAMPLE = ("audio", "filename", "caption", "genre", "prompt_override", "lyrics", "bpm", "key_scale", "time_signature",
           "duration", "language", "instrumental", "raw_lyrics")
_SETTINGS = ("name", "custom_tag", "tag_position", "all_instrumental", "genre_ratio")


def _table(rows) -> Dict[str, Any]:
    return {"headers": TABLE_HEADERS, "data": rows or []}


def _settings_of(builder) -> Dict[str, Any]:
    return {name: getattr(builder.metadata, name) for name in _SETTINGS}


def _sample_of(builder, index: int) -> Dict[str, Any]:
    """A sample by name; the audio as an absolute path, or None when the file is not there."""
    sample = dict(zip(_SAMPLE, dataset_actions.get_sample_preview(index, builder)))
    audio = sample["audio"]
    sample["audio"] = os.path.abspath(audio) if audio and os.path.isfile(audio) else None
    sample["duration"] = round(float(sample["duration"] or 0), 1)
    return sample


def tensors_info(path: str) -> str:
    """What a folder of preprocessed tensors holds, in words."""
    return dataset_actions.load_training_dataset(path)


class StudioDataset:
    """One dataset at a time. The quick actions do not wait for the engine; labelling and preprocessing take its lock."""

    def __init__(self):
        self._builder = None
        self._path = ""  # the file it was loaded from, or last saved to
        self._guard = threading.Lock()

    def load(self, path: str) -> Dict[str, Any]:
        """Load a dataset file: its status, table, first sample and settings. A failed load keeps the one in hand."""
        with self._guard:
            status, builder = dataset_actions.load_dataset_file(path)
            rows = builder.get_samples_dataframe_data() if builder and builder.samples else []
            if rows:
                self._builder, self._path = builder, path
        return {
            "status": status, "table": _table(rows), "count": len(rows), "sample": _sample_of(builder, 0),
            "settings": _settings_of(builder) if rows else None,
        }

    def current(self) -> Dict[str, Any]:
        """The dataset in hand with its changes not saved yet, as ``load`` gives it, and its file: for a tab that comes back."""
        with self._guard:
            builder = self._builder
            samples = builder.samples if builder else []
            return {
                "status": "", "path": self._path, "count": len(samples), "sample": self.sample(0),
                "table": _table(builder.get_samples_dataframe_data() if samples else []),
                "settings": _settings_of(builder) if samples else None,
            }

    def sample(self, index: int) -> Dict[str, Any]:
        """One sample, empty when there is none at that place."""
        return _sample_of(self._builder, index)

    def edit(self, index: int, caption: str, genre: str, prompt_override: str, lyrics: str, bpm: Optional[float],
             key_scale: str, time_signature: str, language: str, instrumental: bool) -> Dict[str, Any]:
        """Write the fields of a sample (in memory: ``save`` writes the file)."""
        with self._guard:
            rows, status, _ = dataset_actions.save_sample_edit(
                index, caption, genre, prompt_override, lyrics, round(bpm) if bpm else None, key_scale, time_signature,
                language, instrumental, self._builder)
        return {"status": status, "table": _table(rows)}

    def settings(self, custom_tag: str, tag_position: str, all_instrumental: bool, genre_ratio: int) -> None:
        """Apply the dataset's settings to every sample."""
        with self._guard:
            if self._builder is None:
                return
            dataset_actions.update_settings(custom_tag, tag_position, all_instrumental, genre_ratio, self._builder)
            if not custom_tag:  # update_settings skips an empty tag: the old one could not be removed
                self._builder.set_custom_tag("", tag_position)

    def save(self, path: str, name: str) -> str:
        """Write the dataset file; returns the status."""
        with self._guard:
            status = dataset_actions.save_dataset(path, name, self._builder)[0]
            if status.startswith("✅"):
                self._path = path
            return status

    def label(self, dit_handler, llm_handler, skip_metas: bool, format_lyrics: bool, transcribe_lyrics: bool,
              only_unlabeled: bool) -> Dict[str, Any]:
        """Have the language model describe the samples."""
        with tasks.engine_lock:
            rows, status, _ = dataset_actions.auto_label_all(
                dit_handler, llm_handler, self._builder, skip_metas, format_lyrics, transcribe_lyrics, only_unlabeled)
        return {"status": status, "table": _table(rows)}

    def preprocess(self, dit_handler, path: str, output_dir: str, mode: str) -> str:
        """Load a dataset file and make its training tensors; returns the status."""
        with tasks.engine_lock:
            loaded = self.load(path)
            if not loaded["count"]:
                return loaded["status"]
            return dataset_actions.preprocess_dataset(output_dir, mode, dit_handler, self._builder)
