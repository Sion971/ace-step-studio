"""Tests of merge-dit.py (run by CI on the CPU, with small fake models)."""
import importlib.util
import json
import pathlib
import tempfile
import unittest
from unittest import mock

try:
    import torch
    from safetensors import safe_open
    from safetensors.torch import save_file
except ImportError:  # the installer helper tests run without torch on some machines
    torch = None

_spec = importlib.util.spec_from_file_location("merge_dit", pathlib.Path(__file__).with_name("merge-dit.py"))
md = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(md)


def _tensors(seed):
    g = torch.Generator().manual_seed(seed)
    return {
        "decoder.layers.0.attn.weight": torch.randn(64, 64, generator=g),
        "decoder.layers.0.attn.bias": torch.randn(64, generator=g),
        "decoder.layers.1.mlp.weight": torch.randn(128, 64, generator=g),
        "encoder.embed.weight": torch.randn(32, 64, generator=g),
        "quantizer.codebook_index": torch.arange(16, dtype=torch.int64) + seed,
    }


def _write_model(folder, tensors, sharded=False, config=None):
    folder.mkdir(parents=True)
    if sharded:
        names = sorted(tensors)
        half = len(names) // 2
        weight_map = {}
        for i, part in enumerate((names[:half], names[half:]), 1):
            fname = f"model-0000{i}-of-00002.safetensors"
            save_file({n: tensors[n].contiguous() for n in part}, str(folder / fname))
            weight_map.update({n: fname for n in part})
        (folder / "model.safetensors.index.json").write_text(json.dumps({"metadata": {}, "weight_map": weight_map}))
    else:
        save_file({n: t.contiguous() for n, t in tensors.items()}, str(folder / "model.safetensors"))
    (folder / "config.json").write_text(json.dumps(config or {"model_version": "sft", "is_turbo": False}))
    (folder / "modeling_acestep_v15_xl_base.py").write_text("# model code of A\n")
    (folder / "silence_latent.pt").write_bytes(b"latent of A")


def _read_output(out):
    index = json.loads((out / "model.safetensors.index.json").read_text())
    result = {}
    for fname in sorted(set(index["weight_map"].values())):
        with safe_open(str(out / fname), framework="pt") as f:
            for name in f.keys():
                result[name] = f.get_tensor(name)
    return index, result


@unittest.skipIf(torch is None, "torch and safetensors are not installed")
class MergeTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self._tmp.name)
        self.a, self.b, self.out = self.root / "xl-sft", self.root / "xl-turbo", self.root / "merged"
        self.logs = []

    def tearDown(self):
        self._tmp.cleanup()

    def merge(self, **kwargs):
        args = dict(weight_b=0.5, log=self.logs.append)
        args.update(kwargs)
        return md.merge(self.a, self.b, self.out, **args)

    def test_floats_are_mixed_in_float32_and_saved_in_bf16_integers_come_from_a(self):
        ta, tb = _tensors(1), _tensors(2)
        _write_model(self.a, ta)
        _write_model(self.b, tb)
        self.merge(weight_b=0.3)
        _, result = _read_output(self.out)
        self.assertEqual(set(result), set(ta))
        for name, tensor in ta.items():
            if tensor.is_floating_point():
                expected = (0.7 * tensor.float() + 0.3 * tb[name].float()).to(torch.bfloat16)
                self.assertEqual(result[name].dtype, torch.bfloat16, name)
                self.assertTrue(torch.equal(result[name], expected), name)
            else:
                self.assertTrue(torch.equal(result[name], tensor), name)

    def test_the_output_is_sharded_with_an_index_naming_every_tensor(self):
        _write_model(self.a, _tensors(1))
        _write_model(self.b, _tensors(2))
        summary = self.merge(shard_bytes=10_000)
        index, result = _read_output(self.out)
        files = sorted(set(index["weight_map"].values()))
        self.assertGreater(len(files), 1)
        self.assertEqual(files, sorted(p.name for p in self.out.glob("*.safetensors")))
        for f in files:  # each shard stays under the limit unless it holds one tensor larger than it
            with safe_open(str(self.out / f), framework="pt") as s:
                names = list(s.keys())
            size = sum(result[n].numel() * result[n].element_size() for n in names)
            self.assertTrue(size <= 10_000 or len(names) == 1, f)
        self.assertEqual(index["metadata"]["total_size"], sum(t.numel() * t.element_size() for t in result.values()))
        self.assertEqual(summary["tensors"], len(result))

    def test_support_files_come_from_a_and_the_config_records_the_merge(self):
        _write_model(self.a, _tensors(1), sharded=True)
        (self.a / "README.md").write_text("# ACE-Step XL SFT\n")  # Hugging Face's card and git file describe A, not the merge
        (self.a / ".gitattributes").write_text("*.safetensors filter=lfs\n")
        _write_model(self.b, _tensors(2))
        self.merge(weight_b=0.5)
        self.assertFalse((self.out / "README.md").exists())
        self.assertFalse((self.out / ".gitattributes").exists())
        self.assertEqual((self.out / "modeling_acestep_v15_xl_base.py").read_text(), "# model code of A\n")
        self.assertEqual((self.out / "silence_latent.pt").read_bytes(), b"latent of A")
        config = json.loads((self.out / "config.json").read_text())
        self.assertEqual(config["model_version"], "sft")
        self.assertFalse(config["is_turbo"])
        self.assertEqual(config["_merge"]["weight_b"], 0.5)
        self.assertEqual(config["_merge"]["a"], "xl-sft")
        self.assertEqual(config["_merge"]["b"], "xl-turbo")
        self.assertFalse(list(self.out.glob("model-0000?-of-00002.safetensors")))  # A's shards are not copied

    def test_a_sharded_input_is_read_like_a_single_file(self):
        ta, tb = _tensors(1), _tensors(2)
        _write_model(self.a, ta)
        _write_model(self.b, tb, sharded=True)
        self.merge(weight_b=1.0)
        _, result = _read_output(self.out)
        name = "decoder.layers.1.mlp.weight"
        self.assertTrue(torch.equal(result[name], tb[name].to(torch.bfloat16)))

    def assertRefused(self, fragment, **kwargs):
        with self.assertRaises(md.MergeError) as ctx:
            self.merge(**kwargs)
        self.assertIn(fragment, str(ctx.exception))
        self.assertFalse(self.out.exists())
        self.assertFalse(self.out.with_name(self.out.name + ".partial").exists())

    def test_different_tensor_names_stop_before_writing(self):
        tb = _tensors(2)
        tb["extra.weight"] = tb.pop("encoder.embed.weight")
        _write_model(self.a, _tensors(1))
        _write_model(self.b, tb)
        self.assertRefused("encoder.embed.weight")

    def test_different_shapes_stop_before_writing(self):
        tb = _tensors(2)
        tb["decoder.layers.0.attn.weight"] = torch.randn(64, 32)
        _write_model(self.a, _tensors(1))
        _write_model(self.b, tb)
        self.assertRefused("decoder.layers.0.attn.weight")

    def test_the_same_model_twice_is_refused(self):
        _write_model(self.a, _tensors(1))
        self.b = self.root / "xl-sft" / ".." / "xl-sft"
        self.assertRefused("same")

    def test_a_weight_outside_zero_to_one_is_refused(self):
        _write_model(self.a, _tensors(1))
        _write_model(self.b, _tensors(2))
        self.assertRefused("weight", weight_b=1.5)

    def test_too_little_disk_space_is_refused_before_writing(self):
        _write_model(self.a, _tensors(1))
        _write_model(self.b, _tensors(2))
        with mock.patch.object(md.shutil, "disk_usage", return_value=(10**9, 10**9, 100)):
            self.assertRefused("disk")

    def test_an_existing_output_is_left_alone(self):
        _write_model(self.a, _tensors(1))
        _write_model(self.b, _tensors(2))
        self.out.mkdir()
        (self.out / "keep.txt").write_text("mine")
        with self.assertRaises(md.MergeError) as ctx:
            self.merge()
        self.assertIn("exists", str(ctx.exception))
        self.assertEqual([p.name for p in self.out.iterdir()], ["keep.txt"])

    def test_a_partial_output_from_a_failed_run_is_replaced(self):
        _write_model(self.a, _tensors(1))
        _write_model(self.b, _tensors(2))
        partial = self.out.with_name(self.out.name + ".partial")
        partial.mkdir()
        (partial / "model-00001-of-00009.safetensors").write_bytes(b"half written")
        self.merge()
        self.assertFalse(partial.exists())
        self.assertFalse((self.out / "model-00001-of-00009.safetensors").exists())
        _read_output(self.out)

    def test_the_command_line_reports_a_refusal_with_exit_1(self):
        _write_model(self.a, _tensors(1))
        with mock.patch("builtins.print") as printed:
            code = md.main(["--a", str(self.a), "--b", str(self.root / "missing"), "--out", str(self.out)])
        self.assertEqual(code, 1)
        self.assertIn("missing", " ".join(str(c.args[0]) for c in printed.call_args_list))

    def test_the_command_line_merges(self):
        _write_model(self.a, _tensors(1))
        _write_model(self.b, _tensors(2))
        with mock.patch("builtins.print"):
            code = md.main(["--a", str(self.a), "--b", str(self.b), "--out", str(self.out), "--weight-b", "0.5"])
        self.assertEqual(code, 0)
        _read_output(self.out)


if __name__ == "__main__":
    unittest.main()
