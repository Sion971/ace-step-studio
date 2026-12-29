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


def test_a_folder_takes_its_name_once_every_file_is_there(tmp_path):
    out = tmp_path / "model"
    with safe_save.whole_folder(out) as part:
        (part / "a").write_text("1")
        assert part.name == "model.partial" and not out.exists()
    assert [p.name for p in tmp_path.iterdir()] == ["model"] and (out / "a").read_text() == "1"


def test_a_folder_that_exists_is_changed_only_at_the_end_and_loses_only_the_weights_replaced(tmp_path):
    out = tmp_path / "model"
    (out / "other").mkdir(parents=True)
    for name in ("model.safetensors", "config.json", "notes.txt", "other/model.safetensors", "model-00001-of-00004.safetensors", "model_mine.safetensors", "model-fp32.safetensors"):
        (out / name).write_text("former")
    with safe_save.whole_folder(out) as part:
        for name in ("model-00001-of-00002.safetensors", "model-00002-of-00002.safetensors", "model.safetensors.index.json", "config.json"):
            (part / name).write_text("new")
        (part / "other").mkdir()
        (part / "other/b").write_text("new")
        assert (out / "model.safetensors").read_text() == "former"
    assert {str(p.relative_to(out)): p.read_text() for p in out.rglob("*") if p.is_file()} == {
        "model-00001-of-00002.safetensors": "new", "model-00002-of-00002.safetensors": "new", "model.safetensors.index.json": "new",
        "config.json": "new", "notes.txt": "former", "model_mine.safetensors": "former", "model-fp32.safetensors": "former", "other/model.safetensors": "former", "other/b": "new"}
    assert [p.name for p in tmp_path.iterdir()] == ["model"]


def test_a_failure_leaves_no_folder_and_the_former_one_whole(tmp_path):
    (tmp_path / "former").mkdir()
    (tmp_path / "former" / "model.safetensors").write_text("former")
    (tmp_path / "former.partial").mkdir()  # left by a computer switched off
    (tmp_path / "former.partial" / "old").write_text("old")
    for name in ("former", "new"):
        with pytest.raises(OSError):
            with safe_save.whole_folder(tmp_path / name) as part:
                assert list(part.iterdir()) == []
                (part / "model.safetensors").write_text("ha")
                raise OSError("No space left on device")
    assert [str(p.relative_to(tmp_path)) for p in tmp_path.rglob("*")] == ["former", "former/model.safetensors"]


def test_the_three_tools_use_it():
    for name in ("merge_models.py", "bake_lora.py", "bf16_convert.py"):
        text = (Path(__file__).resolve().parent / name).read_text()
        assert "save_whole(save_file, " in text and " save_file(" not in text, name
        assert "with whole_folder(" in text, name
