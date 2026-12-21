"""Loading tiny DiT checkpoints of several variants in one process, as a model switch does.

Guards the two transformers 5 traps: AutoModel reusing the first remote class for every later folder, and the
non-persistent buffers (rotary inv_freq, quantizer levels) left as raw memory after from_pretrained.
"""
import json
import tempfile
import unittest
from pathlib import Path

import torch

from acestep.models.common.configuration_acestep_v15 import AceStepConfig
from acestep.models.dit_class import VARIANT_MODULES, dit_class_for, load_dit, variant_for


def _tiny_config(variant):
    kw = dict(hidden_size=64, intermediate_size=128, num_hidden_layers=2, num_attention_heads=4, num_key_value_heads=2,
              head_dim=16, num_lyric_encoder_hidden_layers=1, num_timbre_encoder_hidden_layers=1,
              num_attention_pooler_hidden_layers=1, text_hidden_dim=32, fsq_dim=64,
              model_version="turbo" if "turbo" in variant else "base")
    if variant.startswith("xl"):
        kw.update(hidden_size=96, intermediate_size=192, num_attention_heads=6, num_key_value_heads=3,
                  encoder_hidden_size=64, encoder_intermediate_size=128, encoder_num_attention_heads=4,
                  encoder_num_key_value_heads=2)
    return AceStepConfig(**kw)


def _inputs(cfg, frames=12):
    g = torch.Generator().manual_seed(5)
    lat = torch.randn(1, frames, cfg.audio_acoustic_hidden_dim, generator=g)
    return dict(
        text_hidden_states=torch.randn(1, 4, cfg.text_hidden_dim, generator=g),
        text_attention_mask=torch.ones(1, 4, dtype=torch.long),
        lyric_hidden_states=torch.randn(1, 5, cfg.text_hidden_dim, generator=g),
        lyric_attention_mask=torch.ones(1, 5, dtype=torch.long),
        refer_audio_acoustic_hidden_states_packed=torch.randn(1, 6, cfg.timbre_hidden_dim, generator=g),
        refer_audio_order_mask=torch.zeros(1, dtype=torch.long),
        attention_mask=torch.ones(1, frames),
        silence_latent=torch.randn(1, 20, cfg.audio_acoustic_hidden_dim, generator=g),
        src_latents=lat.clone(),
        chunk_masks=torch.ones(1, frames, cfg.audio_acoustic_hidden_dim),
        is_covers=torch.tensor([0]),
    )


def _generate(model, variant):
    kw = dict(seed=7, use_cache=False, dcw_enabled=False)
    kw.update(fix_nfe=8, shift=3.0) if "turbo" in variant else kw.update(infer_steps=3, shift=1.0,
                                                                          diffusion_guidance_scale=3.0)
    out = model.generate_audio(**_inputs(model.config), **kw)
    return out["target_latents"] if isinstance(out, dict) else out


def _save(variant, folder):
    import importlib

    module = importlib.import_module(VARIANT_MODULES[variant])
    cfg = _tiny_config(variant)
    cfg._attn_implementation = "sdpa"
    torch.manual_seed(1)
    model = module.AceStepConditionGenerationModel(cfg).float().eval()
    model.save_pretrained(folder)
    conf = json.loads((folder / "config.json").read_text())
    conf["auto_map"] = {"AutoConfig": "configuration_acestep_v15.AceStepConfig",
                        "AutoModel": f"{VARIANT_MODULES[variant].rsplit('.', 1)[1]}.AceStepConditionGenerationModel"}
    (folder / "config.json").write_text(json.dumps(conf))
    with torch.no_grad():
        return model, _generate(model, variant)


class VariantForTests(unittest.TestCase):
    def test_known_folder_names(self):
        self.assertEqual(variant_for("/x/acestep-v15-xl-turbo-bf16"), "xl_turbo")
        self.assertEqual(variant_for("/x/acestep-v15-turbo"), "turbo")

    def test_unknown_folder_reads_its_auto_map(self):
        with tempfile.TemporaryDirectory() as tmp:
            for name, ref, expected in [
                ("my-xl-sft-finetune", "modeling_acestep_v15_xl_base.AceStepConditionGenerationModel", "xl_sft"),
                ("my-xl-merge", "modeling_acestep_v15_xl_base.AceStepConditionGenerationModel", "xl_base"),
                ("my-2b", "modeling_acestep_v15_turbo.AceStepConditionGenerationModel", "turbo"),
                ("other", "something_else.Model", None),
            ]:
                d = Path(tmp) / name
                d.mkdir()
                (d / "config.json").write_text(json.dumps({"auto_map": {"AutoModel": ref}}))
                self.assertEqual(variant_for(d), expected, name)
            self.assertIsNone(variant_for(Path(tmp) / "missing"))


class FlashAttentionFlagTests(unittest.TestCase):
    def test_every_variant_declares_flash_attention_under_both_names(self):
        # transformers 4.57 accepts _supports_flash_attn_2; transformers 5 reads only _supports_flash_attn and otherwise
        # refuses flash_attention_2 at load time (the engine then falls back to SDPA in normal mode, slower).
        import importlib

        for variant, module in VARIANT_MODULES.items():
            with self.subTest(variant=variant):
                cls = importlib.import_module(module).AceStepConditionGenerationModel
                self.assertTrue(cls._supports_flash_attn)
                self.assertTrue(cls._supports_flash_attn_2)


class NoAutoDocstringTests(unittest.TestCase):
    def test_no_variant_uses_auto_docstring(self):
        # transformers' @auto_docstring only writes a docstring, and logged "Config not found for acestep-v15-..." (an
        # "[ERROR]" under transformers 5) at every import of a model file, for every model load.
        import importlib.util

        for variant, module in VARIANT_MODULES.items():
            with self.subTest(variant=variant):
                source = Path(importlib.util.find_spec(module).origin).read_text(encoding="utf-8")
                self.assertNotIn("@auto_docstring", source)


class OneProcessSeveralVariantsTests(unittest.TestCase):
    def test_each_folder_runs_its_own_class_with_its_buffers(self):
        with tempfile.TemporaryDirectory() as tmp:
            saved = {}
            for variant in ("turbo", "xl_base", "base", "xl_turbo"):
                folder = Path(tmp) / f"tiny-{variant.replace('_', '-')}"
                saved[variant] = (folder,) + _save(variant, folder)
            for variant, (folder, built, expected) in saved.items():
                with self.subTest(variant=variant):
                    model = load_dit(folder, attn_implementation="sdpa", dtype=torch.float32).eval()
                    self.assertIs(type(model), dit_class_for(folder))
                    self.assertEqual(type(model).__module__, VARIANT_MODULES[variant])
                    built_buffers = dict(built.named_buffers())
                    for name, buf in model.named_buffers():
                        if name in built_buffers:
                            self.assertTrue(torch.equal(buf, built_buffers[name]), f"{variant}: buffer {name}")
                    loaded = model.state_dict()
                    for name, weight in built.state_dict().items():
                        self.assertTrue(torch.equal(loaded[name], weight), f"{variant}: weight {name}")
                    with torch.no_grad():
                        got = _generate(model, variant)
                    # Not bit for bit: on some processors the math library rounds by where the weights sit in memory, so
                    # the same model gives 5e-7 more or less once loaded from a file (CI runs 119, 120, 123 and 124).
                    # What this guards against is far above: 7.6e-2 with the buffers lost, another sampler's song.
                    gap = (got - expected).abs().max().item()
                    self.assertLess(gap, 1e-5, variant)


if __name__ == "__main__":
    unittest.main()
