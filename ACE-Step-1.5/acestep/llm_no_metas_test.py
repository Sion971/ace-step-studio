"""The language model without the "metas" of its plan, when the user chose none either: no tempo, key, time signature nor length."""
import unittest
from unittest import mock

from acestep.llm_inference import LLMHandler


class NoMetasTests(unittest.TestCase):
    def run_lm(self, batch, infer_type, user):
        handler = LLMHandler()
        handler.llm_initialized, handler.llm_backend = True, "pt"
        handler.llm, handler.llm_tokenizer = object(), object()
        codes = "<|audio_code_1|>"
        with mock.patch.object(handler, "_run_pt", return_value=[codes] * batch), \
                mock.patch.object(handler, "generate_from_formatted_prompt", return_value=(codes, "ok")), \
                mock.patch.object(handler, "build_formatted_prompt_with_cot", return_value="prompt"):
            return handler.generate_with_stop_condition(
                caption="gospel", lyrics="la", infer_type=infer_type, batch_size=batch, seeds=[1, 2][:batch],
                use_cot_metas=False, user_metadata=user)

    def test_nothing_chosen_is_no_error(self):
        # "'NoneType' object has no attribute 'items'": no song.
        for batch in (1, 2):
            for infer_type in ("llm_dit", "dit"):
                for user in (None, {}):
                    with self.subTest(batch=batch, infer_type=infer_type, user=user):
                        out = self.run_lm(batch, infer_type, user)
                        self.assertTrue(out["success"], out["error"])
                        self.assertEqual(out["metadata"], [{}, {}] if batch == 2 else {})

    def test_what_was_chosen_is_kept(self):
        self.assertEqual(self.run_lm(1, "dit", {"bpm": 90, "keyscale": None})["metadata"], {"bpm": 90})


if __name__ == "__main__":
    unittest.main()
