"""A baked model must sound like the base with its LoRA: the same change as PEFT and as the engine, or no file at all.

Run: python3 -m pytest -q app/server/scripts/bake_lora_test.py
"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

torch = pytest.importorskip("torch")
peft = pytest.importorskip("peft")
from safetensors.torch import load_file, save_file  # noqa: E402

SCRIPTS = Path(__file__).resolve().parent


class Block(torch.nn.Module):
    def __init__(self, width):
        super().__init__()
        self.cross_attn = torch.nn.ModuleDict({"q_proj": torch.nn.Linear(width, width, bias=False), "k_proj": torch.nn.Linear(width, width, bias=False)})
        self.ff = torch.nn.Linear(width, 2 * width)


class Decoder(torch.nn.Module):
    def __init__(self, width):
        super().__init__()
        self.layers = torch.nn.ModuleList([Block(width) for _ in range(2)])


def base_model(folder, width=8):
    """A model as the engine keeps it: the DiT under "decoder.", in two files with their index."""
    torch.manual_seed(0)
    decoder = Decoder(width)
    weights = {f"decoder.{k}": v.clone() for k, v in decoder.state_dict().items()} | {"encoder.weight": torch.ones(3)}
    names = sorted(weights)
    folder.mkdir()
    index = {}
    for i, part in enumerate((names[:4], names[4:]), 1):
        save_file({k: weights[k] for k in part}, str(folder / f"model-0000{i}-of-00002.safetensors"), metadata={"format": "pt"})
        index |= {k: f"model-0000{i}-of-00002.safetensors" for k in part}
    (folder / "model.safetensors.index.json").write_text(json.dumps({"weight_map": index}))
    (folder / "config.json").write_text("{}")
    return decoder, weights


def bake(base, lora, out, strength=1.0):
    run = subprocess.run([sys.executable, str(SCRIPTS / "bake_lora.py"), "--base", str(base), "--lora", str(lora), "--output", str(out),
                          "--strength", str(strength)], capture_output=True, text=True, timeout=120)
    events = [json.loads(line) for line in run.stdout.splitlines() if line.strip()]
    return run.returncode, events


def whole(folder):
    return {k: v for f in sorted(folder.glob("*.safetensors")) for k, v in load_file(str(f)).items()}


def trained_lora(decoder, folder, **config):
    model = peft.get_peft_model(decoder, peft.LoraConfig(r=4, target_modules=["q_proj", "k_proj"], **config))
    for name, p in model.named_parameters():
        if "lora_B" in name:
            torch.nn.init.normal_(p, std=0.1)
    model.save_pretrained(str(folder))
    return model


@pytest.mark.parametrize("config", [{"lora_alpha": 16}, {"lora_alpha": 16, "use_rslora": True}])
def test_a_lora_trained_here_gives_what_peft_gives(tmp_path, config):
    decoder, before = base_model(tmp_path / "base")
    model = trained_lora(decoder, tmp_path / "lora", **config)
    code, events = bake(tmp_path / "base", tmp_path / "lora", tmp_path / "out")
    assert code == 0, events[-1]
    assert events[-1]["event"] == "done" and events[-1]["applied"] == 4
    expected = {f"decoder.{k}": v for k, v in model.merge_and_unload().state_dict().items()}
    out = whole(tmp_path / "out")
    assert set(out) == set(before)
    for name, tensor in expected.items():
        assert torch.allclose(out[name], tensor, atol=5e-3), name
    changed = "decoder.layers.0.cross_attn.q_proj.weight"
    assert (out[changed] - before[changed]).abs().max() > 0.05
    # The same files as the base, so its index stays right.
    assert sorted(p.name for p in (tmp_path / "out").iterdir()) == sorted(p.name for p in (tmp_path / "base").iterdir())


def test_the_strength_scales_the_change(tmp_path):
    decoder, before = base_model(tmp_path / "base")
    trained_lora(decoder, tmp_path / "lora", lora_alpha=16)
    for name, strength in (("one", 1.0), ("half", 0.5)):
        assert bake(tmp_path / "base", tmp_path / "lora", tmp_path / name, strength)[0] == 0
    key = "decoder.layers.1.cross_attn.k_proj.weight"
    one, half = (whole(tmp_path / n)[key] - before[key] for n in ("one", "half"))
    assert torch.allclose(one * 0.5, half, atol=1e-5)


def test_a_lokr_is_baked_too(tmp_path):
    _, before = base_model(tmp_path / "base")
    (tmp_path / "lokr").mkdir()
    w1, w2 = torch.randn(2, 2), torch.randn(4, 4)
    save_file({"lycoris_layers_1_cross_attn_q_proj.lokr_w1": w1, "lycoris_layers_1_cross_attn_q_proj.lokr_w2": w2,
               "lycoris_layers_1_cross_attn_q_proj.alpha": torch.tensor(1.0)}, str(tmp_path / "lokr" / "lokr_weights.safetensors"))
    code, events = bake(tmp_path / "base", tmp_path / "lokr", tmp_path / "out")
    assert code == 0, events[-1]
    key = "decoder.layers.1.cross_attn.q_proj.weight"
    assert torch.allclose(whole(tmp_path / "out")[key], before[key] + torch.kron(w1, w2), atol=1e-4)


def test_a_lora_made_for_another_model_is_refused_and_leaves_no_model(tmp_path):
    base_model(tmp_path / "base", width=8)
    decoder, _ = base_model(tmp_path / "other", width=16)
    trained_lora(decoder, tmp_path / "lora", lora_alpha=16)
    code, events = bake(tmp_path / "base", tmp_path / "lora", tmp_path / "out")
    assert code == 1
    assert events[-1]["event"] == "error"
    assert "do not fit" in events[-1]["message"] and "small-card" not in events[-1]["message"]
    assert not (tmp_path / "out").exists()
