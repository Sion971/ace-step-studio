"""Where each scheduler puts its steps: its name and its description are a promise."""
import unittest
from statistics import NormalDist

import torch

from acestep.models.common.samplers import SCHEDULER_TYPES, build_schedule


def schedule(name, steps=50, dtype=torch.float64):
    return build_schedule(name, steps, 1.0, torch.device("cpu"), dtype)


def in_range(t, low, high):
    return int(((t >= low) & (t <= high)).sum())


class ScheduleTests(unittest.TestCase):
    def test_all_go_down_from_noise_to_the_clean_song(self):
        for name in SCHEDULER_TYPES:
            for steps in (1, 2, 8, 50, 200):
                for dtype in (torch.float32, torch.bfloat16):
                    t = schedule(name, steps, dtype)
                    self.assertEqual((len(t), t.dtype, t[0].item(), t[-1].item()), (steps + 1, dtype, 1.0, 0.0), name)
                    self.assertTrue(bool((t[1:] <= t[:-1]).all()), (name, steps, dtype))
                    self.assertFalse(bool(t.isnan().any()), name)

    def test_logit_normal_is_not_the_linear_one(self):
        # Its formula took the logit, then the sigmoid of it: 0.003 away from linear at most.
        t = schedule("logit_normal")
        self.assertGreater((t - schedule("linear")).abs().max().item(), 0.05)
        self.assertGreater(in_range(t, 0.25, 0.75), 30)  # 26 when linear
        # The quantiles of sigmoid(N(0, 1)).
        self.assertAlmostEqual(t[10].item(), torch.sigmoid(torch.tensor(NormalDist().inv_cdf(0.8), dtype=torch.float64)).item(), delta=0.002)
        self.assertAlmostEqual(t[25].item(), 0.5, places=6)

    def test_beta_puts_its_steps_at_both_ends(self):
        from scipy.stats import beta
        t = schedule("beta")
        linear = schedule("linear")
        self.assertGreater(in_range(t, 0.0, 0.1), in_range(linear, 0.0, 0.1))
        self.assertGreater(in_range(t, 0.9, 1.0), in_range(linear, 0.9, 1.0))
        for i in range(51):
            self.assertAlmostEqual(t[i].item(), beta.ppf(1 - i / 50, 0.6, 0.6), places=6)

    def test_sway_puts_its_steps_at_the_noise_end(self):
        # F5-TTS counts from the noise, this file from the clean song: taken as it was, it did the opposite.
        t = schedule("sway")
        self.assertGreater(in_range(t, 0.8, 1.0), 2 * in_range(t, 0.0, 0.2))


if __name__ == "__main__":
    unittest.main()
