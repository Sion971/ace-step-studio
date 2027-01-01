"""The optimizer asked for is the one that trains, and the warmup told is the one applied."""

import sys
import unittest
from unittest import mock

import torch

from acestep.training_v2.optim import build_optimizer, build_scheduler, missing_library, saved_optimizer, schedule_info, skip_steps


def _params():
    return [torch.nn.Parameter(torch.ones(4, 4))]


class OptimizerTests(unittest.TestCase):
    def test_prodigy_without_its_library_is_refused_not_replaced(self):
        """AdamW took its place without a word, with the rate of 1 that Prodigy needs."""
        with mock.patch.dict(sys.modules, {"prodigyopt": None}):
            self.assertIn("prodigyopt", missing_library("prodigy"))
            with self.assertRaisesRegex(RuntimeError, "prodigyopt.*install.*another optimizer"):
                build_optimizer(_params(), "prodigy", lr=1.0, device_type="cpu")
            self.assertIsNone(missing_library("adamw"))

    def test_prodigy_is_prodigy(self):
        self.assertIsNone(missing_library("prodigy"))
        optimizer = build_optimizer(_params(), "prodigy", lr=1.0, device_type="cpu")
        self.assertEqual(type(optimizer).__name__, "Prodigy")

    def test_a_saved_state_tells_its_optimizer(self):
        for name in ("adamw", "adafactor", "prodigy"):
            params = _params()
            optimizer = build_optimizer(params, name, lr=0.01, device_type="cpu")
            self.assertEqual(saved_optimizer(optimizer.state_dict()), None if name == "adamw" else name)  # no step yet
            params[0].grad = torch.ones(4, 4)
            optimizer.step()
            self.assertEqual(saved_optimizer(optimizer.state_dict()), name)
        for state in ({"state1": 0, "state2": 0}, {"__bnb_optimizer_quant_state__": {"state1": 0}}):
            self.assertEqual(saved_optimizer({"param_groups": [{}], "state": {0: {"step": 1, **state}}}), "adamw8bit")

    def test_without_warmup_the_training_has_its_whole_rate(self):
        """A warmup of 0 left the first tenth of the rate for the whole run."""
        for kind in ("cosine", "cosine_restarts", "linear", "constant"):
            optimizer = build_optimizer(_params(), "adamw", lr=0.01, device_type="cpu")
            scheduler = build_scheduler(optimizer, kind, total_steps=100, warmup_steps=0, lr=0.01)
            self.assertAlmostEqual(optimizer.param_groups[0]["lr"], 0.01)
            optimizer.step()
            scheduler.step()
            self.assertGreater(optimizer.param_groups[0]["lr"], 0.0098, kind)

    def test_a_schedule_moved_to_a_step_is_the_one_a_whole_run_has_there(self):
        for kind in ("cosine", "cosine_restarts", "linear", "constant"):
            with self.subTest(kind=kind):
                def fresh():
                    optimizer = build_optimizer(_params(), "adamw", lr=0.01, device_type="cpu")
                    return optimizer, build_scheduler(optimizer, kind, total_steps=100, warmup_steps=10, lr=0.01)
                optimizer, scheduler = fresh()
                whole = []
                for _ in range(100):
                    optimizer.step()
                    scheduler.step()
                    whole.append(scheduler.get_last_lr()[0])
                for step in (4, 10, 50, 99):
                    optimizer, scheduler = fresh()
                    skip_steps(scheduler, step)
                    rates = [optimizer.param_groups[0]["lr"]]
                    while len(rates) <= 100 - step:
                        optimizer.step()
                        scheduler.step()
                        rates.append(optimizer.param_groups[0]["lr"])
                    for mine, theirs in zip(rates, whole[step - 1:]):
                        self.assertAlmostEqual(mine, theirs, places=9)

    def test_the_warmup_told_is_the_one_applied(self):
        self.assertIn("Warmup: 6 steps (100 asked: at most a tenth of the 60 steps)", schedule_info("adamw", "cosine", 60, 100))
        self.assertIn("Warmup: 100 steps", schedule_info("adamw", "cosine", 5000, 100))
        self.assertNotIn("asked", schedule_info("adamw", "cosine", 5000, 100))
        self.assertIn("constant", schedule_info("prodigy", "cosine", 60, 0))
        optimizer = build_optimizer(_params(), "adamw", lr=1.0, device_type="cpu")
        scheduler = build_scheduler(optimizer, "constant", total_steps=60, warmup_steps=100, lr=1.0)
        rates = []
        for _ in range(8):
            rates.append(scheduler.get_last_lr()[0])
            optimizer.step()
            scheduler.step()
        self.assertEqual([r < 0.999 for r in rates], [True] * 6 + [False] * 2)


if __name__ == "__main__":
    unittest.main()
