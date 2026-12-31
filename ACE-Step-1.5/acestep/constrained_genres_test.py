"""The genres the language model writes, held to the vocabulary."""

import os
import tempfile
import unittest

from acestep.constrained_logits_processor import MetadataConstrainedLogitsProcessor

WORDS = ["", "\n", " ", "  ", "   ", " \n", "old", " school", "school", ",", " rock", "pop", "x", "<think>", "</think>"]


class Tokenizer:
    """One token per word above, one per other character."""

    def __init__(self):
        self.words = WORDS + [chr(c) for c in range(33, 127) if chr(c) not in WORDS]

    def __len__(self):
        return len(self.words)

    vocab_size = property(__len__)
    eos_token_id = 0

    def get_vocab(self):
        return {word: i for i, word in enumerate(self.words)}

    def decode(self, ids, **_kw):
        return "".join(self.words[int(i)] for i in ids)

    def encode(self, text, **_kw):
        out = []
        while text:
            word = max((w for w in self.words if w and text.startswith(w)), key=len, default=None)
            if word is None:  # not in this vocabulary
                out.append(0)
                text = text[1:]
                continue
            out.append(self.words.index(word))
            text = text[len(word):]
        return out

    def convert_tokens_to_ids(self, token):
        return self.words.index(token) if token in self.words else None


class GenresTests(unittest.TestCase):
    def setUp(self):
        with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
            f.write("old\nold school\npop, rock\n")
        self.addCleanup(os.unlink, f.name)
        self.fsm = MetadataConstrainedLogitsProcessor(Tokenizer(), genres_vocab_path=f.name, skip_genres=False)

    def after(self, written):
        self.fsm.accumulated_value = written
        return {self.fsm.tokenizer.decode([i]) for i in self.fsm._get_allowed_genres_tokens()}

    def test_a_genre_goes_on_or_ends(self):
        self.assertEqual(self.after("old"), {"\n", " ", " school", "  ", "   "})
        self.assertEqual(self.after("old school"), {"\n"})
        self.assertEqual(self.after("pop"), {","})
        self.assertEqual(self.after("pop,"), {" ", "  ", "   ", " rock"})

    def test_a_space_is_not_followed_by_another_one(self):
        """The model could write spaces after "old" until the end of its budget: no key, no lyrics."""
        for written in ("old ", "old   ", "pop, "):
            allowed = self.after(written)
            self.assertTrue(allowed, written)
            self.assertFalse({a for a in allowed if not a.strip() and a != "\n"}, written)
        self.assertIn("school", self.after("old "))

    def test_a_space_no_genre_has_there_is_not_offered(self):
        self.assertNotIn(" ", self.after("pop"))

    def test_an_end_followed_by_a_space_still_ends(self):
        self.assertEqual(self.after("old school "), {"\n"})


if __name__ == "__main__":
    unittest.main()
