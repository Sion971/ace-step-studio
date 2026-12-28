"""A model file cut in the middle (Stop, Studio closed, disk full) must not look like a finished one.

Run: python3 -m pytest -q app/server/scripts/safe_save_test.py
"""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import safe_save  # noqa: E402


def test_the_file_takes_its_name_once_whole(tmp_path):
    seen = []

    def save(tensors, path, metadata=None):
        seen.append((Path(path).name, (tmp_path / "model.safetensors").exists(), metadata))
        Path(path).write_bytes(b"whole")

    out = tmp_path / "model.safetensors"
    safe_save.save_whole(save, {"a": 1}, out, {"format": "pt"})
    assert seen == [("model.safetensors.part", False, {"format": "pt"})]
    assert out.read_bytes() == b"whole"
    assert [p.name for p in tmp_path.iterdir()] == ["model.safetensors"]


def test_a_failed_save_leaves_nothing_and_keeps_the_former_file(tmp_path):
    out = tmp_path / "model.safetensors"
    out.write_bytes(b"former")

    def save(tensors, path, metadata=None):
        Path(path).write_bytes(b"ha")
        raise OSError("No space left on device")

    with pytest.raises(OSError):
        safe_save.save_whole(save, {}, out, {})
    assert out.read_bytes() == b"former"
    assert [p.name for p in tmp_path.iterdir()] == ["model.safetensors"]


def test_the_three_tools_use_it():
    for name in ("merge_models.py", "bake_lora.py", "bf16_convert.py"):
        text = (Path(__file__).resolve().parent / name).read_text()
        assert "save_whole(save_file, " in text and " save_file(" not in text, name
