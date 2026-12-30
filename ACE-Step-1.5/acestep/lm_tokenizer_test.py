"""The language model's tokenizer is read without giving its 65,535 audio codes a second time, and it is the same tokenizer."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    from tokenizers import AddedToken, Tokenizer, models, pre_tokenizers
    from transformers import AutoTokenizer
    from acestep import lm_tokenizer
    _IMPORT_ERROR = None
except ImportError as exc:  # pragma: no cover - dependency guard
    _IMPORT_ERROR = exc

CODES = [f"<|audio_code_{i}|>" for i in range(40)]


@unittest.skipIf(_IMPORT_ERROR is not None, f"import failed: {_IMPORT_ERROR}")
class LmTokenizerTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = folder.name
        words = ["<|endoftext|>", "rock", "piano", "bpm"]
        raw = Tokenizer(models.WordLevel({w: i for i, w in enumerate(words)}, unk_token="<|endoftext|>"))
        raw.pre_tokenizer = pre_tokenizers.Whitespace()
        raw.add_special_tokens([AddedToken(c, normalized=False) for c in CODES])
        raw.save(str(Path(self.path) / "tokenizer.json"))
        (Path(self.path) / "tokenizer_config.json").write_text(json.dumps({
            "tokenizer_class": "PreTrainedTokenizerFast", "pad_token": "<|endoftext|>", "additional_special_tokens": CODES,
        }))

    def test_it_is_the_same_tokenizer(self):
        usual, ours = AutoTokenizer.from_pretrained(self.path), lm_tokenizer.load_lm_tokenizer(self.path)
        text = "rock <|audio_code_3|><|audio_code_39|> piano"
        self.assertEqual(ours(text)["input_ids"], usual(text)["input_ids"])
        self.assertEqual(ours.get_vocab(), usual.get_vocab())
        ids = usual(text)["input_ids"]
        for skip in (False, True):
            self.assertEqual(ours.decode(ids, skip_special_tokens=skip), usual.decode(ids, skip_special_tokens=skip))
        self.assertEqual(ours.pad_token_id, usual.pad_token_id)

    def test_the_codes_are_not_given_a_second_time(self):
        # transformers looks for each of them in a list of all of them: 17 to 23 seconds at every start.
        self.assertFalse(set(CODES) & set(lm_tokenizer.load_lm_tokenizer(self.path).all_special_tokens))

    def test_a_code_missing_from_the_file_is_given_the_usual_way(self):
        config = Path(self.path) / "tokenizer_config.json"
        config.write_text(json.dumps({**json.loads(config.read_text()), "additional_special_tokens": [*CODES, "<|audio_code_40|>"]}))
        self.assertEqual(len(lm_tokenizer.load_lm_tokenizer(self.path)("<|audio_code_40|>")["input_ids"]), 1)

    def test_the_engine_uses_it(self):
        from acestep import llm_inference
        with patch.object(llm_inference, "load_lm_tokenizer", side_effect=RuntimeError("asked")), \
                patch.object(llm_inference.os.path, "exists", return_value=True):
            status, ok = llm_inference.LLMHandler().initialize(checkpoint_dir=self.path, lm_model_path="lm", backend="pt", device="cpu")
        self.assertFalse(ok)
        self.assertIn("asked", status)


if __name__ == "__main__":
    unittest.main()
