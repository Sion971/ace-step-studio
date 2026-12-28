"""The merge goes by the names of the tensors, not of the files: an XL in four files and one in a single file gave a copy of the first.

Run: python3 -m pytest -q app/server/scripts/merge_models_test.py
"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

torch = pytest.importorskip("torch")
from safetensors.torch import load_file, save_file  # noqa: E402

SCRIPT = Path(__file__).resolve().parent / "merge_models.py"


def model(folder, files):
    folder.mkdir()
    (folder / "config.json").write_text("{}")
    for name, tensors in files.items():
        save_file({k: v.clone() for k, v in tensors.items()}, str(folder / name), metadata={"format": "pt"})
    return folder


def merge(a, b, out, *options):
    run = subprocess.run([sys.executable, str(SCRIPT), "--model-a", str(a), "--model-b", str(b), "--output", str(out), *options],
                         capture_output=True, text=True, timeout=120)
    return run.returncode, [json.loads(line) for line in run.stdout.splitlines() if line.strip()][-1]


ONES, THREES = torch.ones(4, 4), torch.full((4, 4), 3.0)


def test_two_models_cut_in_different_files_are_really_merged(tmp_path):
    a = model(tmp_path / "a", {"model-1.safetensors": {"x": ONES, "n": torch.tensor([7])}, "model-2.safetensors": {"y": ONES}})
    b = model(tmp_path / "b", {"model.safetensors": {"x": THREES, "y": THREES, "n": torch.tensor([9])}})
    code, last = merge(a, b, tmp_path / "out", "--alpha", "0.25")
    assert code == 0 and last["event"] == "done", last
    out = {k: v for f in (tmp_path / "out").glob("*.safetensors") for k, v in load_file(str(f)).items()}
    assert torch.equal(out["x"], ONES * 1.5) and torch.equal(out["y"], ONES * 1.5) and out["n"].item() == 7
    assert sorted(p.name for p in (tmp_path / "out").iterdir()) == ["config.json", "model-1.safetensors", "model-2.safetensors"]


@pytest.mark.parametrize("other", [{"x": THREES}, {"x": THREES, "y": torch.ones(8, 8)}])
def test_two_models_of_another_kind_are_refused_before_writing(tmp_path, other):
    a = model(tmp_path / "a", {"model.safetensors": {"x": ONES, "y": ONES}})
    b = model(tmp_path / "b", {"model.safetensors": other})
    code, last = merge(a, b, tmp_path / "out")
    assert code == 1 and "not the same kind of model" in last["message"], last
    assert not (tmp_path / "out").exists()
