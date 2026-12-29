"""A tool stopped halfway leaves no model folder, and does not touch the one it was to replace: two files of four looked like a model.

Run: python3 -m pytest -q app/server/scripts/tools_stop_test.py
"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

torch = pytest.importorskip("torch")
from safetensors.torch import load_file, save_file  # noqa: E402

SCRIPTS = Path(__file__).resolve().parent
WEIGHT = "decoder.layers.0.cross_attn.q_proj.weight"


def model(folder, value):
    """Four files and their index, big enough for the third not to be written before the stop."""
    folder.mkdir()
    index = {}
    for i in range(1, 5):
        file = f"model-0000{i}-of-00004.safetensors"
        tensors = {f"decoder.layers.{i - 1}.cross_attn.q_proj.weight": torch.full((64, 64), value)} | {f"w{i}.{j}": torch.full((1000, 1000), value) for j in range(20)}
        save_file(tensors, str(folder / file), metadata={"format": "pt"})
        index |= {name: file for name in tensors}
    (folder / "model.safetensors.index.json").write_text(json.dumps({"weight_map": index}))
    (folder / "config.json").write_text('{"dtype": "float32"}')
    return folder


def lora(folder):
    folder.mkdir()
    (folder / "adapter_config.json").write_text(json.dumps({"peft_type": "LORA", "r": 2, "lora_alpha": 2, "target_modules": ["q_proj"]}))
    name = "base_model.model.layers.0.cross_attn.q_proj.lora_"
    save_file({f"{name}A.weight": torch.ones(2, 64), f"{name}B.weight": torch.ones(64, 2)}, str(folder / "adapter_model.safetensors"))
    return folder


@pytest.fixture(params=["merge_models.py", "bf16_convert.py", "bake_lora.py"])
def tool(request, tmp_path):
    base = model(tmp_path / "a", 1.0)
    models = tmp_path / "checkpoints"
    models.mkdir()
    out = models / "a-bf16"
    options = {"merge_models.py": lambda: ["--model-a", base, "--model-b", model(tmp_path / "b", 3.0), "--output", out],
               "bf16_convert.py": lambda: ["--source", base, "--output", models],
               "bake_lora.py": lambda: ["--base", base, "--lora", lora(tmp_path / "lora"), "--output", out]}[request.param]()
    return [sys.executable, str(SCRIPTS / request.param), *map(str, options)], out


@pytest.mark.skipif(sys.platform == "win32", reason="Windows ends a process at once: the .partial folder stays, and the Studio does not list it")
@pytest.mark.parametrize("exists", [False, True])
def test_stopped_after_a_file_it_leaves_things_as_they_were(tool, exists):
    command, out = tool
    if exists:
        model(out, 7.0)
    child = subprocess.Popen(command, stdout=subprocess.PIPE, text=True)
    for line in child.stdout:
        if json.loads(line)["event"] == "file_done":
            child.terminate()
            break
        assert json.loads(line)["event"] != "error", line
    child.stdout.read()
    assert child.wait(timeout=60) != 0
    assert [p.name for p in out.parent.iterdir()] == (["a-bf16"] if exists else [])
    if exists:
        assert {t.unique().item() for f in out.glob("*.safetensors") for t in load_file(str(f)).values()} == {7.0}


def test_carried_through_it_leaves_the_model_alone_under_its_name(tool):
    command, out = tool
    run = subprocess.run(command, capture_output=True, text=True, timeout=120)
    last = json.loads(run.stdout.splitlines()[-1])
    assert last["event"] == "done" and last["output_dir"] == str(out), last
    assert [p.name for p in out.parent.iterdir()] == ["a-bf16"]
    assert len(list(out.glob("*.safetensors"))) == 4 and (out / "model.safetensors.index.json").is_file()
