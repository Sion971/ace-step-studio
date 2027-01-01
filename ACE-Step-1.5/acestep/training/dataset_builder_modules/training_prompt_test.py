"""What a song is described with in its training: its caption or its genre, never nothing when one of them is written."""
import unittest

from acestep.training.dataset_builder_modules.models import AudioSample
from acestep.training_v2.preprocess_prompt import build_simple_prompt


class TrainingPromptTests(unittest.TestCase):
    def check(self, expected, tag_position="prepend", use_genre=False, **fields):
        self.assertEqual(AudioSample(**fields).get_training_prompt(tag_position, use_genre=use_genre), expected)
        told = build_simple_prompt(fields, tag_position, use_genre)  # the same, for the command line
        self.assertEqual(told.split("# Caption\n")[1].split("\n\n# Metas")[0], expected)

    def test_the_one_asked_for_when_both_are_written(self):
        both = {"caption": "slow gospel", "genre": "gospel"}
        self.check("slow gospel", **both)
        self.check("gospel", use_genre=True, **both)
        self.check("gospel", prompt_override="genre", **both)
        self.check("slow gospel", prompt_override="caption", use_genre=True, **both)

    def test_the_other_one_when_it_is_empty(self):
        # Drawn by the genre ratio with no genre written, the song was learned without a word.
        for empty in ("", "  "):
            self.check("slow gospel", use_genre=True, caption="slow gospel", genre=empty)
            self.check("slow gospel", prompt_override="genre", caption="slow gospel", genre=empty)
            self.check("gospel", caption=empty, genre="gospel")
            self.check("gospel", prompt_override="caption", caption=empty, genre="gospel")

    def test_the_trigger_word_stays(self):
        self.check("sion, slow gospel", use_genre=True, caption="slow gospel", custom_tag="sion")
        self.check("gospel, sion", tag_position="append", genre="gospel", custom_tag="sion")
        self.check("sion", tag_position="replace", genre="gospel", custom_tag="sion")
        self.check("sion", custom_tag="sion")
        self.check("")


if __name__ == "__main__":
    unittest.main()
