"""The six DiT variants run one copy of the model code, with the two samplers and the two XL differences kept as before.

Before, each variant folder held its own 2,500-line copy, for about a hundred lines of real difference; a fix made in
one copy had to be made in five others, and the copies had started to drift.
"""
import importlib
import unittest
import weakref
from pathlib import Path

import torch

from acestep.models.common import modeling_acestep_v15 as shared
from acestep.models.dit_class import VARIANT_MODULES
from acestep.models.dit_class_test import _inputs, _tiny_config

SHARED_NAMES = ("AceStepAttention", "AceStepDiTModel", "AceStepConditionEncoder", "AceStepTimbreEncoder",
                "AceStepAudioTokenizer", "AudioTokenDetokenizer", "AceStepLyricEncoder", "pack_sequences",
                "sample_t_r")


def _build(variant):
    cls = importlib.import_module(VARIANT_MODULES[variant]).AceStepConditionGenerationModel
    cfg = _tiny_config(variant)
    cfg._attn_implementation = "sdpa"
    torch.manual_seed(1)
    return cls(cfg).float().eval()


class SharedCodeTests(unittest.TestCase):
    def test_every_variant_runs_the_shared_blocks(self):
        for variant, name in VARIANT_MODULES.items():
            module = importlib.import_module(name)
            with self.subTest(variant=variant):
                for attr in SHARED_NAMES:
                    self.assertIs(getattr(module, attr), getattr(shared, attr), attr)
                self.assertTrue(issubclass(module.AceStepConditionGenerationModel, shared.AceStepConditionGenerationModel))
                self.assertEqual(module.AceStepConditionGenerationModel.__module__, name)

    def test_variant_files_hold_no_model_code(self):
        for variant, name in VARIANT_MODULES.items():
            with self.subTest(variant=variant):
                path = Path(importlib.util.find_spec(name).origin)
                self.assertLess(len(path.read_text(encoding="utf-8").splitlines()), 40)

    def test_each_variant_keeps_its_sampler(self):
        for variant, name in VARIANT_MODULES.items():
            cls = importlib.import_module(name).AceStepConditionGenerationModel
            owner = shared.AceStepTurboGenerationModel if "turbo" in variant else shared.AceStepConditionGenerationModel
            with self.subTest(variant=variant):
                for method in ("generate_audio", "get_x0_from_noise", "flowedit_generate_audio"):
                    self.assertIs(getattr(cls, method), getattr(owner, method), method)


class PlanSwitchMemoryTests(unittest.TestCase):
    """The song follows the language model's plan for the first steps, then goes on without it."""

    def test_the_attention_cache_of_the_plan_is_released_before_the_next_step(self):
        # It holds the keys and values of the whole prompt for every layer. The previous step's outputs still held it while
        # the new one was filled: a 300 s song failed for 4 MB on an 8 GB card at step 8 of 20 (normal mode, XL SFT+Turbo).
        for variant in ("base", "xl_base", "turbo", "xl_turbo"):
            with self.subTest(variant=variant):
                model = _build(variant)
                inputs = _inputs(model.config)
                caches, alive = [], []

                def before(_module, _args, kwargs):
                    cache = kwargs["past_key_values"]
                    if not caches or caches[-1]() is not cache:
                        caches.append(weakref.ref(cache))
                    alive.append(sum(ref() is not None for ref in caches))

                model.decoder.register_forward_pre_hook(before, with_kwargs=True)
                steps = dict(fix_nfe=8, shift=3.0) if "turbo" in variant else dict(infer_steps=5, shift=1.0, diffusion_guidance_scale=3.0)
                with torch.no_grad():
                    model.generate_audio(
                        **inputs, seed=7, dcw_enabled=False, audio_cover_strength=0.4,
                        non_cover_text_hidden_states=inputs["text_hidden_states"] * 0.5,
                        non_cover_text_attention_mask=inputs["text_attention_mask"], **steps)
                self.assertEqual(len(caches), 2, "the switch did not happen")
                self.assertEqual(max(alive), 1, "two caches at once")


class BlockLayoutTests(unittest.TestCase):
    """The patches come out of a convolution transposed: without a copy, every block works on scattered values."""

    def test_the_blocks_get_and_return_values_stored_in_order(self):
        # The first block's layout is kept by the additions of all the others. On an RTX 5060, a 220 s song took 2.40 s a
        # step in flux mode, against 1.72 s for the same blocks fed with values in order (XL, guidance 5).
        for variant in VARIANT_MODULES:
            with self.subTest(variant=variant):
                model = _build(variant)
                seen = []
                for layer in model.decoder.layers:
                    layer.register_forward_hook(
                        lambda _m, args, out: seen.extend([args[0].is_contiguous(), out[0].is_contiguous()]))
                steps = dict(fix_nfe=8, shift=3.0) if "turbo" in variant else dict(infer_steps=2, shift=1.0)
                with torch.no_grad():
                    model.generate_audio(**_inputs(model.config, frames=14), seed=7, dcw_enabled=False, **steps)
                self.assertTrue(seen)
                self.assertTrue(all(seen))


class XlDifferencesTests(unittest.TestCase):
    """XL prepends a token in the timbre encoder and runs the quantizer in float32; the 2B models do neither."""

    def test_the_flags_follow_the_size(self):
        for variant in VARIANT_MODULES:
            model = _build(variant)
            xl = variant.startswith("xl")
            with self.subTest(variant=variant):
                self.assertIs(model.encoder.timbre_encoder.prepend_cls_token, xl)
                self.assertIs(model.tokenizer.quantize_in_float32, xl)

    def test_the_timbre_token_changes_the_output(self):
        model = _build("xl_turbo")
        inp = _inputs(model.config)
        timbre = model.encoder.timbre_encoder
        with torch.no_grad():
            with_token = timbre(inp["refer_audio_acoustic_hidden_states_packed"], inp["refer_audio_order_mask"])[0]
            timbre.prepend_cls_token = False
            without = timbre(inp["refer_audio_acoustic_hidden_states_packed"], inp["refer_audio_order_mask"])[0]
        self.assertFalse(torch.equal(with_token, without))


if __name__ == "__main__":
    unittest.main()
