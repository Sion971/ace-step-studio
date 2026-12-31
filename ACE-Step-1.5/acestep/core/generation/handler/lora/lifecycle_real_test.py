"""LoRA loading and removal with real PEFT and LyCORIS layers: what is heard after a removal is the model as it was."""
import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

import torch

try:
    from peft import LoraConfig, get_peft_model
except ImportError:
    LoraConfig = None

from acestep.core.generation.handler.lora_manager import LoraManagerMixin


class Decoder(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.q_proj = torch.nn.Linear(8, 8)

    def forward(self, x):
        return self.q_proj(x)


class Handler(LoraManagerMixin):
    def __init__(self):
        self.model = SimpleNamespace(decoder=Decoder())
        self.device, self.dtype, self.quantization = "cpu", torch.float32, None
        self._base_decoder = None
        self.lora_loaded = self.use_lora = False
        self.lora_scale = 1.0


@unittest.skipIf(LoraConfig is None, "peft is needed")
class RemovalTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = folder.name
        self.x = torch.randn(2, 8)
        self.handler = Handler()

    def lora(self, name):
        model = get_peft_model(Decoder(), LoraConfig(target_modules=["q_proj"], r=2))
        for key, p in model.named_parameters():
            if "lora_" in key:
                torch.nn.init.ones_(p)
        path = os.path.join(self.dir, name)
        model.save_pretrained(path)
        return path

    def heard(self):
        with torch.no_grad():
            return self.handler.model.decoder(self.x)

    def ok(self, message):
        self.assertTrue(message.startswith("✅"), message)

    def assert_bare(self, before):
        self.assertTrue(torch.equal(self.heard(), before))
        self.assertFalse([n for n, _ in self.handler.model.decoder.named_modules() if "lora" in n.lower()])
        self.assertFalse(self.handler.get_lora_status()["loaded"])

    def test_unloaded_it_is_no_longer_heard_whatever_its_scale(self):
        before = self.heard()
        for scale in (1.0, 0.5, 0.0):
            self.ok(self.handler.load_lora(self.lora("a")))
            self.handler.set_lora_scale(scale)
            self.assertEqual(torch.equal(self.heard(), before), scale == 0)
            self.ok(self.handler.unload_lora())
            self.assert_bare(before)

    def test_removed_one_by_one_the_last_leaves_the_model_bare(self):
        before = self.heard()
        self.ok(self.handler.add_lora(self.lora("a"), "a"))
        one = self.heard()
        self.ok(self.handler.add_lora(self.lora("b"), "b"))
        self.ok(self.handler.remove_lora("b"))
        self.assertTrue(torch.allclose(self.heard(), one))
        self.ok(self.handler.remove_lora("a"))
        self.assert_bare(before)

    def test_a_lokr_can_follow_a_lora_and_be_removed(self):
        try:
            from lycoris import LycorisNetwork, create_lycoris
        except ImportError:
            self.skipTest("lycoris is needed")
        from acestep.training.lokr_utils import lokr_preset, save_lokr_weights
        from acestep.training import path_safety
        self.addCleanup(path_safety.set_safe_root, path_safety.get_safe_root())
        path_safety.set_safe_root(self.dir)
        LycorisNetwork.apply_preset(lokr_preset(["q_proj"]))
        net = create_lycoris(Decoder(), 1.0, linear_dim=2, linear_alpha=2, algo="lokr", factor=2)
        net.apply_to()
        for p in net.parameters():
            torch.nn.init.ones_(p)
        path = os.path.join(self.dir, "lokr")
        save_lokr_weights(net, path, metadata={"lokr_config": {"linear_dim": 2, "linear_alpha": 2, "factor": 2, "target_modules": ["q_proj"]}})
        before = self.heard()
        self.ok(self.handler.load_lora(self.lora("a")))
        self.ok(self.handler.unload_lora())
        for take_off in (lambda: self.handler.unload_lora(), lambda: self.handler.remove_lora("lokr")):
            self.ok(self.handler.load_lora(path))
            self.assertFalse(torch.equal(self.heard(), before))
            self.ok(take_off())
            self.assertTrue(torch.equal(self.heard(), before))

    def test_another_model_takes_nothing_from_the_one_before(self):
        from acestep.core.generation.handler.lora.registry_state import forget_model
        path = self.lora("a")
        self.ok(self.handler.load_lora(path))
        self.handler.model = SimpleNamespace(decoder=Decoder())  # changed with the LoRA still loaded
        forget_model(self.handler)
        self.assertFalse(self.handler.get_lora_status()["loaded"])
        before = self.heard()
        self.ok(self.handler.load_lora(path))  # "already in use"
        self.ok(self.handler.unload_lora())
        self.assert_bare(before)  # it got the weights of the first model

    def test_loading_a_model_forgets_the_lora_of_the_one_before(self):
        from acestep.handler import AceStepHandler
        handler = AceStepHandler()
        for precheck in (("❌ no model", False), None):
            handler._active_loras, handler._base_decoder, handler.lora_loaded = {"a": 1.0}, {"w": 1}, True
            with mock.patch.object(handler, "_ensure_models_present", return_value=precheck), \
                 mock.patch.object(handler, "_sync_model_code_if_needed"), \
                 mock.patch.object(handler, "_load_main_model_from_checkpoint", side_effect=RuntimeError("stop here")):
                handler.initialize_service(self.dir, "acestep-v15-turbo", device="cpu")
            self.assertEqual((handler._active_loras, handler._base_decoder, handler.lora_loaded), ({}, None, False))


if __name__ == "__main__":
    unittest.main()
