"""LoKr adapters go on the target layers only (lokr_preset, 2026-12-03).

A small decoder with the real layer names of the DiT (layers.N.self_attn / cross_attn .q/k/v/o_proj, layers.N.mlp,
an embedding outside the blocks). Skipped without LyCORIS.
"""

import json
import os
import tempfile
import unittest

import torch
import torch.nn as nn

try:
    from lycoris import LycorisNetwork, create_lycoris

    HAVE_LYCORIS = True
except ImportError:  # pragma: no cover - LyCORIS is installed by install.sh / install.bat and the CI
    HAVE_LYCORIS = False

from acestep.training.configs import LoKRConfig

ATTN = ["q_proj", "k_proj", "v_proj", "o_proj"]


class _Attn(nn.Module):
    def __init__(self, d):
        super().__init__()
        for name in ATTN:
            setattr(self, name, nn.Linear(d, d))

    def forward(self, x):
        return self.o_proj(self.q_proj(x) + self.k_proj(x) + self.v_proj(x))


class _Mlp(nn.Module):
    def __init__(self, d):
        super().__init__()
        self.gate_proj, self.up_proj, self.down_proj = nn.Linear(d, d), nn.Linear(d, d), nn.Linear(d, d)

    def forward(self, x):
        return self.down_proj(self.gate_proj(x) * self.up_proj(x))


class _Layer(nn.Module):
    def __init__(self, d):
        super().__init__()
        self.self_attn, self.cross_attn, self.mlp = _Attn(d), _Attn(d), _Mlp(d)
        self.norm = nn.LayerNorm(d)

    def forward(self, x):
        x = x + self.self_attn(self.norm(x))
        x = x + self.cross_attn(x)
        return x + self.mlp(x)


class _Decoder(nn.Module):
    def __init__(self, d=8, n=2):
        super().__init__()
        self.condition_embedder = nn.Linear(d, d)
        self.layers = nn.ModuleList([_Layer(d) for _ in range(n)])

    def forward(self, x):
        x = self.condition_embedder(x)
        for layer in self.layers:
            x = layer(x)
        return x


class _Model(nn.Module):
    def __init__(self):
        super().__init__()
        torch.manual_seed(0)
        self.decoder = _Decoder()


def _old_preset_net(decoder, targets):
    """What training and generation did before 2026-12-03: the default class targets (every Linear) stay on."""
    LycorisNetwork.apply_preset({"target_module": list(_DEFAULT_CLASSES), "target_name": targets,
                                 "unet_target_name": targets, "module_algo_map": {}, "name_algo_map": {},
                                 "exclude_name": [], "use_fnmatch": False})
    return create_lycoris(decoder, 1.0, linear_dim=4, linear_alpha=4, algo="lokr")


_DEFAULT_CLASSES = ["Linear", "Conv1d", "Conv2d", "Conv3d", "GroupNorm", "LayerNorm"]


def _wrapped(net):
    return sorted(m.lora_name for m in net.loras)


@unittest.skipUnless(HAVE_LYCORIS, "LyCORIS is not installed")
class LokrPresetTest(unittest.TestCase):
    def tearDown(self):
        # The preset is class state in LyCORIS: leave the default for the other tests of the process.
        LycorisNetwork.apply_preset({"target_module": list(_DEFAULT_CLASSES), "target_name": [], "unet_target_name": []})

    def _inject(self, targets):
        from acestep.training.lokr_utils import inject_lokr_into_dit

        return inject_lokr_into_dit(_Model(), LoKRConfig(linear_dim=4, linear_alpha=4, target_modules=targets))

    def test_only_the_attention_layers_get_an_adapter_and_all_of_them_train(self):
        _, net, info = self._inject(ATTN)
        names = _wrapped(net)
        self.assertEqual(len(names), 2 * 2 * 4)  # 2 layers x (self + cross) x q/k/v/o
        self.assertFalse([n for n in names if "mlp" in n or "embedder" in n])
        self.assertTrue(all(p.requires_grad for p in net.parameters()))
        self.assertEqual(info["trainable_params"], sum(p.numel() for p in net.parameters()))

    def test_self_attention_only(self):
        # Before: "self_attn.q_proj" matched no name, so every linear layer (MLP included) was made trainable.
        _, net, _ = self._inject([f"self_attn.{t}" for t in ATTN])
        names = _wrapped(net)
        self.assertEqual(len(names), 2 * 4)
        self.assertTrue(all("_self_attn_" in n for n in names), names)

    def test_a_target_is_a_whole_name_not_a_part_of_one(self):
        _, net, _ = self._inject(["o_proj"])
        self.assertEqual(len(_wrapped(net)), 2 * 2)  # not up_proj / down_proj, which also end in "proj"

    def test_no_matching_layer_is_an_error(self):
        with self.assertRaises(ValueError):
            self._inject(["to_q"])

    def test_an_earlier_preset_does_not_leak_in(self):
        LycorisNetwork.apply_preset({"target_module": ["Linear"], "name_algo_map": {"layers.0.mlp.up_proj": {}}})
        _, net, _ = self._inject(ATTN)
        self.assertEqual(len(_wrapped(net)), 16)

    def test_a_file_trained_with_the_old_preset_gives_the_same_output(self):
        """Generation loads an old file (adapters on every Linear, the non-targets frozen at zero) the new way."""
        from acestep.training.lokr_utils import lokr_preset

        x = torch.randn(3, 8, generator=torch.Generator().manual_seed(1))
        old = _Model()
        old_net = _old_preset_net(old.decoder, ATTN)
        old_net.apply_to()
        self.assertEqual(len(old_net.loras), 2 * (8 + 3) + 1)  # every Linear: the old behaviour
        torch.manual_seed(3)
        with torch.no_grad():
            for module in old_net.loras:  # the targets trained (non-zero), the others stayed as created (zero effect)
                if any(t in module.lora_name for t in ATTN):
                    for p in module.parameters():
                        p.copy_(torch.randn_like(p) * 0.1)
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "lokr_weights.safetensors")
            old_net.save_weights(path, dtype=None, metadata={"lokr_config": json.dumps({"target_modules": ATTN})})
            with torch.no_grad():
                expected = old.decoder(x)
                bare = _Model().decoder(x)
            self.assertGreater((expected - bare).abs().max().item(), 1e-4)  # the adapter does change the output

            new = _Model()
            LycorisNetwork.apply_preset(lokr_preset(ATTN))
            new_net = create_lycoris(new.decoder, 1.0, linear_dim=4, linear_alpha=4, algo="lokr")
            new_net.apply_to()
            state = new_net.load_weights(path)
            self.assertNotIn("missing keys", state)
            with torch.no_grad():
                self.assertTrue(torch.equal(new.decoder(x), expected))


if __name__ == "__main__":
    unittest.main()
