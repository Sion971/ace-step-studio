"""What the training tab does to a dataset: load, preview, edit, label, save, preprocess. No Gradio here.

This was in the handlers of the engine's page (``ui/gradio/events/training/``), which call these functions. A dataset is a
``DatasetBuilder``; each action answers with the sentence to show.
"""
import json
import os
from typing import Any, List, Optional, Tuple

from loguru import logger

from acestep.debug_utils import debug_end_for, debug_log_for, debug_start_for
from acestep.training.dataset_builder import DatasetBuilder
from acestep.training.path_safety import safe_path


def load_dataset_file(dataset_path: str) -> Tuple[str, Optional[DatasetBuilder]]:
    """Load a dataset JSON file saved earlier.

    Returns:
        Tuple of (status, builder), the builder None when the path was refused; it has no samples when the file has none.
    """
    if not dataset_path or not dataset_path.strip():
        return "❌ Please enter a dataset path", None
    try:
        dataset_path = safe_path(dataset_path.strip())
    except ValueError:
        return f"❌ Rejected unsafe dataset path: {dataset_path}", None
    debug_log_for("dataset", f"load_dataset_file: path='{dataset_path}'")
    if not os.path.exists(dataset_path):
        return f"❌ Dataset not found: {dataset_path}", None

    builder = DatasetBuilder()
    t0 = debug_start_for("dataset", "load_dataset")
    samples, status = builder.load_dataset(dataset_path)
    debug_end_for("dataset", "load_dataset", t0)
    if not samples:
        return status, builder

    labeled_count = builder.get_labeled_count()
    info = f"📂 Loaded dataset: {builder.metadata.name}\n"
    info += f"🔢 Samples: {len(samples)} ({labeled_count} labeled)\n"
    info += f"🏷️ Custom Tag: {builder.metadata.custom_tag or '(none)'}\n"
    info += "✅ Ready for preprocessing! You can also edit samples below."
    if any((s.formatted_lyrics and not s.lyrics) for s in builder.samples):
        info += "\nℹ️ Showing formatted lyrics where lyrics are empty."
    return info, builder


def get_sample_preview(
    sample_idx: int,
    builder_state: Optional[DatasetBuilder],
):
    """Get preview data for a specific sample.

    Returns:
        Tuple of (audio_path, filename, caption, genre, prompt_override, lyrics,
                  bpm, keyscale, timesig, duration, language, instrumental,
                  raw_lyrics, raw_lyrics_visible).
    """
    empty = (None, "", "", "", "Use Global Ratio", "", None, "", "", 0.0, "instrumental", True, "", False)

    if builder_state is None or not builder_state.samples:
        return empty

    if sample_idx is None:
        return empty

    idx = int(sample_idx)
    if idx < 0 or idx >= len(builder_state.samples):
        return empty

    sample = builder_state.samples[idx]
    has_raw = sample.has_raw_lyrics()

    if sample.prompt_override == "genre":
        override_choice = "Genre"
    elif sample.prompt_override == "caption":
        override_choice = "Caption"
    else:
        override_choice = "Use Global Ratio"

    display_lyrics = sample.lyrics if sample.lyrics else sample.formatted_lyrics

    return (
        sample.audio_path,
        sample.filename,
        sample.caption,
        sample.genre,
        override_choice,
        display_lyrics,
        sample.bpm,
        sample.keyscale,
        sample.timesignature,
        sample.duration,
        sample.language,
        sample.is_instrumental,
        sample.raw_lyrics if has_raw else "",
        has_raw,
    )


def save_sample_edit(
    sample_idx: int,
    caption: str,
    genre: str,
    prompt_override: str,
    lyrics: str,
    bpm: Optional[int],
    keyscale: str,
    timesig: str,
    language: str,
    is_instrumental: bool,
    builder_state: Optional[DatasetBuilder],
) -> Tuple[List[List[Any]], str, DatasetBuilder]:
    """Save edits to a sample.

    Returns:
        Tuple of (table_data, status, builder_state).
    """
    if builder_state is None:
        return [], "❌ No dataset loaded", builder_state

    idx = int(sample_idx)

    if prompt_override == "Genre":
        override_value = "genre"
    elif prompt_override == "Caption":
        override_value = "caption"
    else:
        override_value = None

    updated_lyrics = lyrics if not is_instrumental else "[Instrumental]"
    updated_formatted = updated_lyrics if updated_lyrics and updated_lyrics != "[Instrumental]" else ""
    sample, status = builder_state.update_sample(
        idx,
        caption=caption,
        genre=genre,
        prompt_override=override_value,
        lyrics=updated_lyrics,
        formatted_lyrics=updated_formatted,
        bpm=int(bpm) if bpm else None,
        keyscale=keyscale,
        timesignature=timesig,
        language="unknown" if is_instrumental else language,
        is_instrumental=is_instrumental,
        labeled=True,
    )

    table_data = builder_state.get_samples_dataframe_data()
    return table_data, status, builder_state


def update_settings(
    custom_tag: str,
    tag_position: str,
    all_instrumental: bool,
    genre_ratio: int,
    builder_state: Optional[DatasetBuilder],
) -> DatasetBuilder:
    """Update dataset settings.

    Returns:
        Updated builder_state.
    """
    if builder_state is None:
        return builder_state

    if custom_tag:
        builder_state.set_custom_tag(custom_tag, tag_position)

    builder_state.set_all_instrumental(all_instrumental)
    builder_state.metadata.genre_ratio = int(genre_ratio)

    return builder_state


def save_dataset(
    save_path: str,
    dataset_name: str,
    builder_state: Optional[DatasetBuilder],
) -> Tuple[str, Optional[str]]:
    """Save the dataset to a JSON file.

    Returns:
        Tuple of (status, path of the file), the path None when nothing was written.
    """
    if builder_state is None:
        return "❌ No dataset to save. Please scan a directory first.", None

    if not builder_state.samples:
        return "❌ No samples in dataset.", None

    if not save_path or not save_path.strip():
        return "❌ Please enter a save path.", None

    save_path = save_path.strip()
    if not save_path.lower().endswith(".json"):
        save_path = save_path + ".json"

    status = builder_state.save_dataset(save_path, dataset_name)
    if builder_state.get_labeled_count() == 0:
        status += "\n⚠️ Warning: No samples have been labeled. Consider auto-labeling first."
    return status, save_path


def auto_label_all(
    dit_handler,
    llm_handler,
    builder_state: Optional[DatasetBuilder],
    skip_metas: bool = False,
    format_lyrics: bool = False,
    transcribe_lyrics: bool = False,
    only_unlabeled: bool = False,
    progress=None,
) -> Tuple[List[List[Any]], str, DatasetBuilder]:
    """Auto-label all samples in the dataset.

    Args:
        dit_handler: DiT handler for audio processing.
        llm_handler: LLM handler for caption generation.
        builder_state: Dataset builder state.
        skip_metas: Skip generating BPM/Key/TimeSig but still generate caption/genre.
        format_lyrics: Use LLM to format user-provided lyrics from .txt files.
        transcribe_lyrics: Use LLM to transcribe lyrics from audio.
        only_unlabeled: Only label samples without caption.
        progress: Progress callback.

    Returns:
        Tuple of (table_data, status, builder_state).
    """
    if builder_state is None:
        return [], "❌ Please scan a directory first", builder_state

    if not builder_state.samples:
        return [], "❌ No samples to label. Please scan a directory first.", builder_state

    if dit_handler is None or dit_handler.model is None:
        return (
            builder_state.get_samples_dataframe_data(),
            "❌ Model not initialized. Please initialize the service first.",
            builder_state,
        )

    if llm_handler is None or not llm_handler.llm_initialized:
        return (
            builder_state.get_samples_dataframe_data(),
            "❌ LLM not initialized. Please initialize the service with LLM enabled.",
            builder_state,
        )

    def progress_callback(msg):
        if progress:
            try:
                progress(msg)
            except Exception:
                pass

    samples, status = builder_state.label_all_samples(
        dit_handler=dit_handler,
        llm_handler=llm_handler,
        format_lyrics=format_lyrics,
        transcribe_lyrics=transcribe_lyrics,
        skip_metas=skip_metas,
        only_unlabeled=only_unlabeled,
        progress_callback=progress_callback,
    )

    table_data = builder_state.get_samples_dataframe_data()
    return table_data, status, builder_state


def preprocess_dataset(
    output_dir: str,
    preprocess_mode: str,
    dit_handler,
    builder_state: Optional[DatasetBuilder],
    progress=None,
) -> str:
    """Preprocess dataset to tensor files for fast training.

    Converts audio files to VAE latents and text to embeddings.

    Returns:
        Status message.
    """
    if builder_state is None:
        return "❌ No dataset loaded. Please scan a directory first."

    if not builder_state.samples:
        return "❌ No samples in dataset."

    labeled_count = builder_state.get_labeled_count()
    if labeled_count == 0:
        return "❌ No labeled samples. Please auto-label or manually label samples first."

    if not output_dir or not output_dir.strip():
        return "❌ Please enter an output directory."

    if dit_handler is None or dit_handler.model is None:
        return "❌ Model not initialized. Please initialize the service first."

    def progress_callback(msg):
        if progress:
            try:
                progress(msg)
            except Exception:
                pass

    mode = str(preprocess_mode or "lora").strip().lower()
    if mode not in {"lora", "lokr"}:
        mode = "lora"

    t0 = debug_start_for("dataset", "preprocess_to_tensors")
    output_paths, status = builder_state.preprocess_to_tensors(
        dit_handler=dit_handler,
        output_dir=output_dir.strip(),
        preprocess_mode=mode,
        progress_callback=progress_callback,
    )
    debug_end_for("dataset", "preprocess_to_tensors", t0)

    return status


def load_training_dataset(tensor_dir: str) -> str:
    """Load a preprocessed tensor dataset for training.

    Returns:
        Info text about the dataset.
    """
    if not tensor_dir or not tensor_dir.strip():
        return "❌ Please enter a tensor directory path"

    try:
        tensor_dir = safe_path(tensor_dir.strip())
    except ValueError:
        return f"❌ Rejected unsafe tensor directory path: {tensor_dir}"

    if not os.path.exists(tensor_dir):
        return f"❌ Directory not found: {tensor_dir}"

    if not os.path.isdir(tensor_dir):
        return f"❌ Not a directory: {tensor_dir}"

    manifest_path = os.path.join(tensor_dir, "manifest.json")
    if os.path.exists(manifest_path):
        try:
            with open(manifest_path, "r") as f:
                manifest = json.load(f)

            num_samples = manifest.get("num_samples", 0)
            metadata = manifest.get("metadata", {})
            name = metadata.get("name", "Unknown")
            custom_tag = metadata.get("custom_tag", "")

            info = f"📂 Loaded preprocessed dataset: {name}\n"
            info += f"🔢 Samples: {num_samples} preprocessed tensors\n"
            info += f"🏷️ Custom Tag: {custom_tag or '(none)'}"

            return info
        except Exception as e:
            logger.warning(f"Failed to read manifest: {e}")

    pt_files = [f for f in os.listdir(tensor_dir) if f.endswith(".pt")]

    if not pt_files:
        return f"❌ No .pt tensor files found in {tensor_dir}"

    info = f"📂 Found {len(pt_files)} tensor files in {tensor_dir}\n"
    info += "ℹ️ No manifest.json found - using all .pt files"

    return info
