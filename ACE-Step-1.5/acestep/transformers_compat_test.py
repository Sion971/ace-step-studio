"""The language model's cache is passed under the name the installed transformers expects.

transformers 5 renamed `past_key_values` to `cache` and logs "`past_key_values`/`cache_params` are deprecated. Use `cache`
instead." at the first call that uses the old name (removal announced for 5.40); transformers 4.57 only knows the old name.
"""
import logging
import unittest
from unittest import mock

import torch
from transformers import Qwen3Config, Qwen3ForCausalLM

from acestep.transformers_compat import cache_kwargs, output_cache


def _tiny_lm():
    torch.manual_seed(0)
    config = Qwen3Config(vocab_size=50, hidden_size=32, intermediate_size=64, num_hidden_layers=2, num_attention_heads=4,
                         num_key_value_heads=2, head_dim=8, max_position_embeddings=64)
    return Qwen3ForCausalLM(config).eval()


class CacheKwargsTests(unittest.TestCase):
    def test_the_name_is_the_one_the_model_takes(self):
        import inspect

        model = _tiny_lm()
        (name,) = cache_kwargs(model, None).keys()
        expected = "cache" if "cache" in inspect.signature(type(model).forward).parameters else "past_key_values"
        self.assertEqual(name, expected)

    def test_decoding_with_it_gives_the_same_logits_and_no_deprecation_warning(self):
        model = _tiny_lm()
        ids = torch.tensor([[1, 2, 3, 4]])
        warned = []
        real = logging.Logger.warning_once if hasattr(logging.Logger, "warning_once") else None

        def record(self, msg, *args, **kwargs):
            warned.append(str(msg))
            if real is not None:
                real(self, msg, *args, **kwargs)

        with torch.no_grad(), mock.patch.object(logging.Logger, "warning_once", record, create=True):
            out = model(input_ids=ids, use_cache=True)
            cache = output_cache(out)
            step = model(input_ids=torch.tensor([[5]]), use_cache=True, **cache_kwargs(model, cache))
            whole = model(input_ids=torch.tensor([[1, 2, 3, 4, 5]]))
        self.assertTrue(torch.allclose(step.logits[:, -1], whole.logits[:, -1], atol=1e-5))
        self.assertEqual([m for m in warned if "deprecated" in m and "cache" in m], [])


if __name__ == "__main__":
    unittest.main()
