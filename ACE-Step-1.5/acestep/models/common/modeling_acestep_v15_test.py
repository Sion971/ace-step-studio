"""The six DiT variants run one copy of the model code, with the two samplers and the two XL differences kept as before.

Before, each variant folder held its own 2,500-line copy, for about a hundred lines of real difference; a fix made in
one copy had to be made in five others, and the copies had started to drift.
"""
import importlib
import unittest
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
