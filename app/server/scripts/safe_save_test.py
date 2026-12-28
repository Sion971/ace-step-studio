"""A model file cut in the middle (Stop, Studio closed, disk full) must not look like a finished one.

Run: python3 -m pytest -q app/server/scripts/safe_save_test.py
"""
import subprocess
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


@pytest.mark.skipif(sys.platform == "win32", reason="Windows ends a process at once; the next run writes over the part")
def test_stop_leaves_nothing_behind(tmp_path):
    script = f'''
import sys, time
sys.path.insert(0, {str(Path(safe_save.__file__).parent)!r})
import safe_save
def save(tensors, path, metadata=None):
    open(path, "wb").write(b"ha")
    print("writing", flush=True)
    time.sleep(30)
safe_save.save_whole(save, {{}}, {str(tmp_path / "model.safetensors")!r}, {{}})
'''
    child = subprocess.Popen([sys.executable, "-c", script], stdout=subprocess.PIPE, text=True)
    assert child.stdout.readline().strip() == "writing"
    child.terminate()
    assert child.wait(timeout=10) != 0
    assert list(tmp_path.iterdir()) == []


def test_the_three_tools_use_it():
    for name in ("merge_models.py", "bake_lora.py", "bf16_convert.py"):
        text = (Path(__file__).resolve().parent / name).read_text()
        assert "save_whole(save_file, " in text and " save_file(" not in text, name
