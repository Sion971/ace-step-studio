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
from acestep.training.path_safety import safe_path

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


def _same_file(a: str, b: str) -> bool:
    try:
        return safe_path(a.strip()) == safe_path(b.strip())
    except ValueError:
        return False


def tensors_info(path: str) -> str:
    """What a folder of preprocessed tensors holds, in words."""
    return dataset_actions.load_training_dataset(path)


def _told(status: str, builder=None) -> Dict[str, Any]:
    """The answer of ``StudioDataset.preprocess``."""
    from acestep.training.dataset_builder_modules.preprocess_lyrics import has_words, language_code, only_sounds
    from acestep.training.dataset_builder_modules.preprocess_utils import MAX_TRAINING_SECONDS

    samples = builder.samples if builder else []
    used = [s for s in samples if s.labeled]
    return {
        "status": status,
        "left_out": [s.filename for s in samples if not s.labeled],
        "cut": [s.filename for s in used if s.duration and s.duration > MAX_TRAINING_SECONDS + 1],
        "undescribed": [s.filename for s in used if not s.get_training_prompt(builder.metadata.tag_position).strip()],
        "no_language": [s.filename for s in used if has_words(s.lyrics) and not only_sounds(s.lyrics) and language_code(s.language) == "unknown"],
        "wordless": [s.filename for s in used if not s.is_instrumental and not has_words(s.lyrics)],
    }


class StudioDataset:
    """One dataset at a time. The quick actions do not wait for the engine; labelling and preprocessing take its lock."""

    def __init__(self):
        self._builder = None
        self._path = ""  # the file it was loaded from, or last saved to
        self._unsaved = False  # changed since then
        self._guard = threading.Lock()

    def load(self, path: str) -> Dict[str, Any]:
        """Load a dataset file: its status, table, first sample and settings. A failed load keeps the one in hand."""
        with self._guard:
            status, builder = dataset_actions.load_dataset_file(path)
            rows = builder.get_samples_dataframe_data() if builder and builder.samples else []
            if rows:
                self._builder, self._path, self._unsaved = builder, path, False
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
                "settings": _settings_of(builder) if samples else None, "unsaved": self._unsaved,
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
            self._unsaved = self._unsaved or status.startswith("✅")
        return {"status": status, "table": _table(rows)}

    def settings(self, custom_tag: str, tag_position: str, all_instrumental: bool, genre_ratio: int) -> None:
        """Apply the dataset's settings to every sample."""
        with self._guard:
            if self._builder is None:
                return
            before = self._content()
            dataset_actions.update_settings(custom_tag, tag_position, all_instrumental, genre_ratio, self._builder)
            if not custom_tag:  # update_settings skips an empty tag: the old one could not be removed
                self._builder.set_custom_tag("", tag_position)
            self._unsaved = self._unsaved or self._content() != before

    def _content(self):
        return _settings_of(self._builder), [sample.to_dict() for sample in self._builder.samples]

    def save(self, path: str, name: str) -> str:
        """Write the dataset file; returns the status."""
        with self._guard:
            return self._save(path, name)

    def _save(self, path: str, name: str) -> str:
        status, written = dataset_actions.save_dataset(path, name, self._builder)
        if status.startswith("✅"):
            self._path, self._unsaved = written, False
        return status

    def label(self, dit_handler, llm_handler, skip_metas: bool, format_lyrics: bool, transcribe_lyrics: bool,
              only_unlabeled: bool) -> Dict[str, Any]:
        """Have the language model describe the samples."""
        with tasks.engine_lock:
            try:
                rows, status, _ = dataset_actions.auto_label_all(
                    dit_handler, llm_handler, self._builder, skip_metas, format_lyrics, transcribe_lyrics, only_unlabeled)
            finally:
                self._unsaved = self._builder is not None  # also when it stopped halfway
        return {"status": status, "table": _table(rows)}

    def preprocess(self, dit_handler, path: str, output_dir: str, mode: str) -> Dict[str, Any]:
        """Make the training tensors of a dataset file; returns the status, and the songs to tell about: ``left_out`` (neither
        labelled nor edited), ``cut`` (longer than the training takes), ``undescribed`` (nothing says what they sound like),
        ``no_language`` (words learned in an "unknown" language) and ``wordless`` (sung, and no words: learned as instrumentals).

        What the dataset in hand has not saved is written first when it is that file. Another file leaves it in hand.
        """
        with tasks.engine_lock:
            with self._guard:
                if self._unsaved and _same_file(path, self._path):
                    status = self._save(self._path, self._builder.metadata.name)
                    if self._unsaved:
                        return _told(status)
            status, builder = dataset_actions.load_dataset_file(path)
            if not (builder and builder.samples):
                return _told(status)
            return _told(dataset_actions.preprocess_dataset(output_dir, mode, dit_handler, builder), builder)
