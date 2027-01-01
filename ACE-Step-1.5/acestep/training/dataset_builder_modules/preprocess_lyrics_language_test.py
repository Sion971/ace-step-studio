"""The lyrics a LoRA learns are written as when a song is made: with their language before them."""
import unittest

from acestep.core.generation.handler.prompt_utils import PromptMixin
from acestep.training.dataset_builder_modules.models import AudioSample
from acestep.training.dataset_builder_modules.preprocess_lyrics import lyrics_text
from acestep.training_v2.preprocess_prompt import build_simple_prompt


class LyricsTextTests(unittest.TestCase):
    def test_it_is_the_text_read_when_a_song_is_made(self):
        words = "[Verse]\nMwen la {toujou}"
        self.assertEqual(lyrics_text(words, "ht"), "# Languages\nht\n\n# Lyric\n[Verse]\nMwen la {toujou}<|endoftext|>")
        self.assertEqual(lyrics_text(words, "ht"), PromptMixin()._format_lyrics(words, "ht"))

    def test_a_language_the_model_does_not_know_is_unknown(self):
        # "instrumental" is a choice of the dataset tab, not a language.
        for language in ("instrumental", "", None, "unknown", "klingon"):
            self.assertIn("# Languages\nunknown\n", lyrics_text("la", language))
        self.assertIn("# Languages\nfr\n", lyrics_text("la", " FR "))

    def test_no_lyrics_is_an_instrumental(self):
        for empty in ("", "  ", None):
            self.assertIn("# Lyric\n[Instrumental]<|endoftext|>", lyrics_text(empty, "unknown"))


class NullFieldsTests(unittest.TestCase):
    """A dataset written by hand or by another tool: null is a field left out."""

    def test_a_sample_with_null_fields_is_described_all_the_same(self):
        fields = {"filename": "a.mp3", "caption": None, "genre": "gospel", "lyrics": None, "language": None, "custom_tag": None, "bpm": None}
        sample = AudioSample.from_dict(fields)
        self.assertEqual(sample.get_training_prompt(), "gospel")
        self.assertEqual((sample.lyrics, sample.language, sample.bpm), ("[Instrumental]", "unknown", None))
        self.assertEqual(AudioSample.from_dict({"caption": "pop", "genre": None}).get_training_prompt(use_genre=True), "pop")
        self.assertEqual(AudioSample.from_dict({"caption": None, "genre": None}).get_training_prompt(), "")

    def test_the_command_line_too(self):
        self.assertIn("# Caption\ngospel\n", build_simple_prompt({"caption": None, "genre": "gospel"}))
        self.assertIn("# Caption\npop\n", build_simple_prompt({"caption": "pop", "genre": None, "custom_tag": None}, use_genre=True))
        self.assertIn("# Caption\n\n", build_simple_prompt({"caption": None, "genre": None}))


if __name__ == "__main__":
    unittest.main()
