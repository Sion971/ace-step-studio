"""A converted model says that it is one: the Tools tab reads config.json, and offered it for conversion again.

Run: python3 -m pytest -q app/server/scripts/bf16_convert_test.py
"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

torch = pytest.importorskip("torch")
from safetensors.torch import load_file, save_file  # noqa: E402


def test_the_weights_and_the_config_are_in_bf16(tmp_path):
    source = tmp_path / "model"
    source.mkdir()
    save_file({"a": torch.ones(4, 4)}, str(source / "model.safetensors"))
    (source / "config.json").write_text(json.dumps({"dtype": "float32", "hidden_size": 4}))
    script = Path(__file__).resolve().parent / "bf16_convert.py"
    subprocess.run([sys.executable, str(script), "--source", str(source), "--output", str(tmp_path)], check=True, capture_output=True, timeout=120)
    out = tmp_path / "model-bf16"
    assert load_file(str(out / "model.safetensors"))["a"].dtype == torch.bfloat16
    assert json.loads((out / "config.json").read_text()) == {"dtype": "bfloat16", "hidden_size": 4}
    assert json.loads((source / "config.json").read_text())["dtype"] == "float32"
