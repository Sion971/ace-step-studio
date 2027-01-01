"""A run resumed from a checkpoint goes on from its weights, or does not start: it never begins again from nothing in silence."""
import contextlib
import io
import os
import re
import shutil
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

try:
    import torch
    from peft import LoraConfig, get_peft_model
except ImportError:
    torch = None


@unittest.skipIf(torch is None, "torch and peft are needed")
class ResumeTests(unittest.TestCase):
    def setUp(self):
        from acestep.training import path_safety
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(path_safety.set_safe_root, path_safety.get_safe_root())
        path_safety.set_safe_root(folder.name)
        self.dir = os.path.join(folder.name, "epoch_4")

    def trainer(self, rank=2, adapter_type="lora"):
        decoder = get_peft_model(torch.nn.Sequential(torch.nn.Linear(4, 4)), LoraConfig(target_modules=["0"], r=rank))
        module = SimpleNamespace(model=SimpleNamespace(decoder=SimpleNamespace(_forward_module=decoder)), lycoris_net=None,
                                 device=torch.device("cpu"))
        optimizer = torch.optim.AdamW([p for p in decoder.parameters() if p.requires_grad])
        scheduler = torch.optim.lr_scheduler.ConstantLR(optimizer)
        return SimpleNamespace(module=module, adapter_type=adapter_type), decoder, optimizer, scheduler

    def weights(self, decoder):
        return {name: p.detach().clone() for name, p in decoder.named_parameters() if "lora_" in name}

    def resume(self, trainer, optimizer, path=None):
        from acestep.training_v2.trainer_helpers import resume_checkpoint
        gen = resume_checkpoint(trainer, path or self.dir, optimizer)
        while True:
            try:
                next(gen)
            except StopIteration as end:
                return end.value

    def saved(self):
        from acestep.training_v2.trainer_helpers import save_checkpoint
        trainer, decoder, optimizer, scheduler = self.trainer()
        with torch.no_grad():
            for p in decoder.parameters():
                if p.requires_grad:
                    p.add_(1.0)
        save_checkpoint(trainer, optimizer, scheduler, 4, 40, self.dir)
        return self.weights(decoder)

    def test_a_lora_takes_back_its_weights(self):
        # The names in the file have no adapter in them ("lora_A.weight"), those of the model do: strict=False loaded none.
        before = self.saved()
        trainer, decoder, optimizer, _ = self.trainer()
        self.assertEqual(self.resume(trainer, optimizer), (4, 40))
        after = self.weights(decoder)
        self.assertTrue(before)
        for name, value in before.items():
            self.assertTrue(torch.equal(value, after[name]), name)

    def test_the_weight_decay_asked_is_the_one_used(self):
        self.saved()
        trainer, _, optimizer, _ = self.trainer()
        optimizer.param_groups[0]["weight_decay"] = 0.5
        self.resume(trainer, optimizer)
        self.assertEqual(optimizer.param_groups[0]["weight_decay"], 0.5)

    def test_a_checkpoint_of_another_size_or_kind_is_refused(self):
        self.saved()
        trainer, _, optimizer, _ = self.trainer(rank=4)
        with self.assertRaisesRegex(ValueError, "rank 2.*rank 4.*same"):
            self.resume(trainer, optimizer)
        trainer, _, optimizer, _ = self.trainer(adapter_type="lokr")
        with self.assertRaisesRegex(ValueError, "LoKr"):
            self.resume(trainer, optimizer)

    def test_a_folder_without_weights_is_refused(self):
        os.makedirs(self.dir)
        trainer, _, optimizer, _ = self.trainer()
        with self.assertRaisesRegex(ValueError, "no LoRA weights"):
            self.resume(trainer, optimizer)

    def test_a_checkpoint_that_cannot_be_written_whole_is_not_there(self):
        # A full disk: the weights were written, the state was not, and the folder looked like any checkpoint.
        from acestep.training_v2.trainer_helpers import save_checkpoint
        before = self.saved()
        trainer, _, optimizer, scheduler = self.trainer()
        last = os.path.join(os.path.dirname(self.dir), "epoch_5")

        def full(_state, path):
            with open(path, "wb") as f:
                f.write(b"PK")
            raise RuntimeError("PytorchStreamWriter failed writing file data/3: file write failed")

        for folder in (last, self.dir):  # a new one, and one already there
            with mock.patch("torch.save", full), self.assertRaisesRegex(RuntimeError, "checkpoint.*not saved.*disk full.*file write failed"):
                save_checkpoint(trainer, optimizer, scheduler, 5, 50, folder)
        self.assertEqual(os.listdir(os.path.dirname(self.dir)), ["epoch_4"])
        trainer, decoder, optimizer, _ = self.trainer()
        self.assertEqual(self.resume(trainer, optimizer), (4, 40))
        for name, value in self.weights(decoder).items():
            self.assertTrue(torch.equal(value, before[name]), name)

    def test_a_checkpoint_saved_again_replaces_the_former_one(self):
        self.saved()
        open(os.path.join(self.dir, "old"), "w").close()
        self.saved()
        self.assertEqual(os.listdir(os.path.dirname(self.dir)), ["epoch_4"])
        self.assertNotIn("old", os.listdir(self.dir))

    def held(self, times):
        """Windows refuses to rename a folder while another program reads in it (an antivirus, just after the write)."""
        from acestep.training_v2 import trainer_helpers
        rename, clock = trainer_helpers.Path.rename, SimpleNamespace(now=0.0, tries=0)

        def refuse(path, target):
            clock.tries += 1
            if clock.tries <= times:
                raise PermissionError(13, "Access is denied")
            return rename(path, target)

        def sleep(seconds):
            clock.now += seconds
        for patch in (mock.patch.object(trainer_helpers.Path, "rename", refuse),
                      mock.patch.object(trainer_helpers, "time", SimpleNamespace(monotonic=lambda: clock.now, sleep=sleep), create=True)):
            patch.start()
            self.addCleanup(patch.stop)
        return clock

    def test_a_folder_held_for_a_moment_does_not_stop_the_run(self):
        clock = self.held(5)
        self.saved()
        self.assertEqual(os.listdir(os.path.dirname(self.dir)), ["epoch_4"])
        self.assertEqual(clock.tries, 6)

    def test_a_folder_held_for_good_is_told_as_such(self):
        clock = self.held(10 ** 6)
        with self.assertRaisesRegex(RuntimeError, "not saved.*another program.*antivirus.*denied") as told:
            self.saved()
        self.assertNotIn("disk full", str(told.exception))
        self.assertTrue(10 <= clock.now < 11, clock.now)

    def test_a_damaged_checkpoint_is_refused(self):
        # It said "[OK] Resumed from epoch 0" and trained the weights of epoch 4 all over again.
        for name in ("training_state.pt", "adapter_model.safetensors"):
            for size in (0, 100):
                with self.subTest(name=name, size=size):
                    self.saved()
                    os.truncate(os.path.join(self.dir, name), size)
                    trainer, _, optimizer, _ = self.trainer()
                    with self.assertRaisesRegex(ValueError, f"{name} cannot be read.*earlier checkpoint"):
                        self.resume(trainer, optimizer)

    def test_a_path_that_is_not_there_stops_the_run(self):
        from acestep.training_v2.cli.validation import validate_paths
        os.makedirs(os.path.join(self.dir, "m"))
        args = SimpleNamespace(checkpoint_dir=self.dir, model_variant="m", dataset_dir=self.dir, resume_from=os.path.join(self.dir, "none"))
        self.assertFalse(validate_paths(args))
        args.resume_from = None
        self.assertTrue(validate_paths(args))


@unittest.skipIf(torch is None, "torch and peft are needed")
class WholeRunTests(unittest.TestCase):
    """``train.py fixed`` on a model of two small blocks, on the processor."""

    def setUp(self):
        from acestep.models.base.modeling_acestep_v15_base import AceStepConditionGenerationModel
        from acestep.models.common.configuration_acestep_v15 import AceStepConfig
        from acestep.training import path_safety
        from acestep.training_v2 import make_test_fixtures, ui
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = os.path.realpath(folder.name)
        self.addCleanup(path_safety.set_safe_root, path_safety.get_safe_root())
        path_safety.set_safe_root(self.dir)
        self.addCleanup(ui.set_plain_mode, ui.plain_mode)
        config = AceStepConfig(
            hidden_size=32, intermediate_size=64, num_hidden_layers=2, num_attention_heads=4, num_key_value_heads=2, head_dim=8,
            num_lyric_encoder_hidden_layers=1, num_timbre_encoder_hidden_layers=1, num_attention_pooler_hidden_layers=1,
            num_audio_decoder_hidden_layers=1, fsq_dim=32, text_hidden_dim=32, vocab_size=100)
        AceStepConditionGenerationModel(config).save_pretrained(os.path.join(self.dir, "ck", "acestep-v15-base"))
        with mock.patch.object(make_test_fixtures, "_ENCODER_DIM", 32):
            make_test_fixtures.generate_fixtures(os.path.join(self.dir, "tensors"), 2, 32, 8)

    def run_fixed(self, *more):
        from acestep.training_v2.cli.common import build_root_parser
        from acestep.training_v2.cli.train_fixed import run_fixed
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = run_fixed(build_root_parser().parse_args([
                "--yes", "--plain", "fixed", "--checkpoint-dir", os.path.join(self.dir, "ck"), "--model-variant", "base",
                "--dataset-dir", os.path.join(self.dir, "tensors"), "--output-dir", os.path.join(self.dir, "out"), "--batch-size", "1",
                "--gradient-accumulation", "1", "--save-every", "1", "--optimizer-type", "adamw", "--precision", "fp32",
                "--warmup-steps", "0", "--num-workers", "0", "--log-every", "1", "--device", "cpu", "--alpha", "8", *more]))
        return code, out.getvalue()

    def final(self):
        from safetensors.torch import load_file
        return load_file(os.path.join(self.dir, "out", "final", "adapter_model.safetensors"))

    def test_a_run_resumed_goes_on_from_its_weights(self):
        code, out = self.run_fixed("--rank", "4", "--lr", "0.01", "--epochs", "2")
        self.assertEqual(code, 0, out)
        before = self.final()
        folder = os.path.join(self.dir, "out", "checkpoints")
        last = os.path.join(folder, next(f for f in os.listdir(folder) if f.startswith("epoch_2")))
        code, out = self.run_fixed("--rank", "4", "--lr", "0.01", "--epochs", "3", "--resume-from", last)
        self.assertEqual(code, 0, out)
        after = self.final()
        # One epoch away from them: another start is ten times further.
        self.assertLess(max((before[k] - after[k]).abs().max().item() for k in before), 0.05)
        for epochs in ("1", "2"):
            code, out = self.run_fixed("--rank", "4", "--epochs", epochs, "--resume-from", last)
            self.assertEqual(code, 1)
            self.assertRegex(out, r"\[FAIL\] Training failed: .*epoch 2.*nothing left to train")
        code, out = self.run_fixed("--rank", "8", "--epochs", "4", "--resume-from", last)
        self.assertRegex(out, r"\[FAIL\] Training failed: .*rank 4.*rank 8.*same")
        code, out = self.run_fixed("--adapter-type", "lokr", "--epochs", "2", "--resume-from", last)
        self.assertEqual(code, 1)
        self.assertIn("cannot resume from", out)

    def test_more_epochs_follow_the_curve_of_the_whole_run(self):
        """The curve of the first run came back with the checkpoint: cosine rose again, linear stayed at its end."""
        folder = os.path.join(self.dir, "out", "checkpoints")
        for adapter in (("--rank", "4"), ("--adapter-type", "lokr")):
            for kind, lowest, highest in (("cosine", 0.0045, 0.0055), ("linear", 0.0045, 0.0060), ("constant", 0.01, 0.01)):
                with self.subTest(adapter=adapter, kind=kind):
                    run = (*adapter, "--scheduler-type", kind)
                    code, out = self.run_fixed(*run, "--lr", "0.01", "--epochs", "5")
                    self.assertEqual(code, 0, out)
                    last = os.path.join(folder, next(f for f in os.listdir(folder) if f.startswith("epoch_5")))
                    code, out = self.run_fixed(*run, "--lr", "0.01", "--epochs", "10", "--resume-from", last)
                    self.assertEqual(code, 0, out)
                    rate = float(re.search(r"Learning rate: (\S+) at step 10 of 20", out).group(1))
                    self.assertTrue(lowest <= rate <= highest, rate)
                    # Another rate asked is the one used.
                    code, out = self.run_fixed(*run, "--lr", "0.001", "--epochs", "10", "--resume-from", last)
                    self.assertAlmostEqual(float(re.search(r"Learning rate: (\S+) at", out).group(1)), rate / 10, places=5)
                    shutil.rmtree(os.path.join(self.dir, "out"))

    def checkpoint(self, epoch):
        folder = os.path.join(self.dir, "out", "checkpoints")
        return os.path.join(folder, next(f for f in os.listdir(folder) if f.startswith(f"epoch_{epoch}_")))

    def test_the_epochs_resumed_draw_their_own_chance(self):
        """Same seed set again at each resume: the songs, the noise and the instants of epochs 1, 2, 3 came back."""
        from acestep.training_v2 import fixed_lora_module
        drawn, draw = [], fixed_lora_module.sample_timesteps

        def noted(*args, **kw):
            out = draw(*args, **kw)
            drawn.append((out[0] if isinstance(out, tuple) else out).flatten()[0].item())
            return out

        with mock.patch.object(fixed_lora_module, "sample_timesteps", noted):
            for adapter in (("--rank", "4"), ("--adapter-type", "lokr")):
                with self.subTest(adapter=adapter):
                    runs = []
                    for more in (("--epochs", "1"), ("--epochs", "2", "--resume-from", 1), ("--epochs", "3", "--resume-from", 2),
                                 ("--epochs", "3", "--resume-from", 2)):
                        drawn.clear()
                        code, out = self.run_fixed(*adapter, *(self.checkpoint(m) if isinstance(m, int) else m for m in more))
                        self.assertEqual(code, 0, out)
                        runs.append(tuple(drawn))
                    self.assertEqual(len(set(runs[:3])), 3, runs)
                    self.assertEqual(runs[2], runs[3])  # the seed still decides
                    shutil.rmtree(os.path.join(self.dir, "out"))

    def test_a_damaged_checkpoint_stops_the_run(self):
        for adapter, weights in ((("--rank", "4"), "adapter_model.safetensors"), (("--adapter-type", "lokr"), "lokr_weights.safetensors")):
            for name in ("training_state.pt", weights):
                with self.subTest(name=name, adapter=adapter):
                    code, out = self.run_fixed(*adapter, "--epochs", "1")
                    self.assertEqual(code, 0, out)
                    os.truncate(os.path.join(self.checkpoint(1), name), 100)
                    code, out = self.run_fixed(*adapter, "--epochs", "2", "--resume-from", self.checkpoint(1))
                    self.assertEqual(code, 1)
                    self.assertRegex(out, rf"\[FAIL\] Training failed: cannot resume from .*{name} cannot be read")
                    shutil.rmtree(os.path.join(self.dir, "out"))

    def test_a_pause_is_not_told_as_the_end(self):
        code, out = self.run_fixed("--rank", "4", "--epochs", "1")
        self.assertIn("Training Complete", out)
        self.assertIn("Final weights", out)
        pause = os.path.join(self.dir, "pause")
        open(pause, "w").close()
        with mock.patch.dict(os.environ, {"ACESTEP_TRAINING_PAUSE_FILE": pause}):
            code, out = self.run_fixed("--rank", "4", "--epochs", "3")
        self.assertEqual(code, 0, out)
        self.assertIn("Training Paused", out)
        self.assertNotIn("Training Complete", out)
        self.assertNotIn("Final weights", out)  # those of the run before

    def test_another_alpha_is_refused(self):
        """It multiplies what is already learned: from 8 to 32, a LoRA four times as strong."""
        for adapter, alpha in ((("--rank", "4"), "--alpha"), (("--adapter-type", "lokr", "--lokr-linear-dim", "4", "--lokr-linear-alpha", "8"), "--lokr-linear-alpha")):
            with self.subTest(adapter=adapter):
                code, out = self.run_fixed(*adapter, "--epochs", "1")
                self.assertEqual(code, 0, out)
                code, out = self.run_fixed(*adapter, alpha, "32", "--epochs", "2", "--resume-from", self.checkpoint(1))
                self.assertEqual(code, 1)
                self.assertRegex(out, r"\[FAIL\] Training failed: .*alpha 8.*alpha 32.*same")
                shutil.rmtree(os.path.join(self.dir, "out"))

    def test_prodigy_trains_and_resumes_as_prodigy(self):
        folder = os.path.join(self.dir, "out", "checkpoints")
        saved = lambda epoch: os.path.join(folder, next(f for f in os.listdir(folder) if f.startswith(f"epoch_{epoch}")))
        for adapter in (("--rank", "4"), ("--adapter-type", "lokr")):
            with self.subTest(adapter=adapter):
                prodigy = (*adapter, "--optimizer-type", "prodigy", "--lr", "1")
                code, out = self.run_fixed(*prodigy, "--epochs", "2")
                self.assertEqual(code, 0, out)
                self.assertIn("Scheduler: constant", out)
                code, out = self.run_fixed(*prodigy, "--epochs", "3", "--resume-from", saved(2))
                self.assertEqual(code, 0, out)
                # The state of one means nothing to the other: a "prodigy" run of before was made with AdamW.
                code, out = self.run_fixed(*adapter, "--epochs", "4", "--resume-from", saved(3))
                self.assertEqual(code, 1)
                self.assertRegex(out, r"\[FAIL\] Training failed: .*prodigy.*adamw.*same")
                shutil.rmtree(os.path.join(self.dir, "out"))

    def test_prodigy_without_its_library_stops_before_the_model_is_loaded(self):
        with mock.patch.dict(sys.modules, {"prodigyopt": None}):
            code, out = self.run_fixed("--rank", "4", "--epochs", "1", "--optimizer-type", "prodigy")
        self.assertEqual(code, 1)
        self.assertRegex(out, r"prodigyopt")
        self.assertNotIn("Loading model", out)

    def test_a_run_that_fails_does_not_end_as_a_success(self):
        for more, reason in ((("--rank", "0"), "positive integer"), (("--rank", "4", "--lr", "1e30"), "diverged")):
            code, out = self.run_fixed("--epochs", "4", *more)
            self.assertEqual(code, 1, out[-500:])
            self.assertIn("[FAIL] Training failed", out)
            self.assertIn(reason, out)
            self.assertFalse(os.path.exists(os.path.join(self.dir, "out", "final")))


if __name__ == "__main__":
    unittest.main()
