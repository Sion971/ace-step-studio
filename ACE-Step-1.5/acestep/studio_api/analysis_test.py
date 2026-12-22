"""The Studio's audio analysis: what the models hear, by name."""
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

from acestep.audio_tempo import Tempo
from acestep.studio_api import analysis, tasks

HEARD = SimpleNamespace(success=True, status_message="ok", caption="dreamy pop", lyrics="[Verse]\nla", bpm=96,
                        duration=187.4, keyscale="A minor", language="fr", timesignature="4")


class AnalysisTests(unittest.TestCase):
    def setUp(self):
        self.dit = mock.Mock()
        self.dit.convert_src_audio_to_codes.return_value = "<|audio_code_1|>"
        self.llm = SimpleNamespace(llm_initialized=True)
        self.file = tempfile.NamedTemporaryFile(suffix=".mp3")
        self.addCleanup(self.file.close)

    def run_it(self, heard=HEARD):
        with mock.patch("acestep.studio_api.analysis.understand_music", return_value=heard):
            return analysis.run_analysis(self.dit, self.llm, self.file.name)

    def test_what_the_engine_understood_by_name(self):
        self.assertEqual(self.run_it(), {
            "understood": True, "status": "ok", "caption": "dreamy pop", "lyrics": "[Verse]\nla", "bpm": 96,
            "duration": 187.4, "key_scale": "A minor", "language": "fr", "time_signature": "4"})
        self.dit.convert_src_audio_to_codes.assert_called_once_with(self.file.name)

    def test_the_tempo_is_measured_not_guessed(self):
        heard = SimpleNamespace(**{**vars(HEARD), "bpm": 300})
        with mock.patch("acestep.audio_tempo.measure_file", return_value=Tempo(75.8, 0.4)) as measured:
            self.assertEqual(self.run_it(heard)["bpm"], 76)
        measured.assert_called_once_with(self.file.name)

    def test_without_a_language_model_it_says_so(self):
        self.llm.llm_initialized = False
        out = self.run_it()
        self.assertFalse(out["understood"])
        self.assertIn("language model", out["status"])  # it was the name of a sentence that did not exist
        self.assertEqual((out["caption"], out["bpm"]), ("", None))

    def test_a_song_the_engine_could_not_read_says_why(self):
        # The page showed a warning, which the Studio never saw: its answer was empty.
        self.dit.convert_src_audio_to_codes.side_effect = RuntimeError("no card")
        self.assertIn("no card", self.run_it()["status"])
        self.dit.model = None
        self.assertIn("model", self.run_it()["status"])
        self.assertNotIn("messages.", self.run_it()["status"])

    def test_a_missing_file_is_refused(self):
        for path in (None, "", 3, "/no/such/file.mp3"):
            with self.assertRaises(tasks.RequestError):
                analysis.check_path(path)


if __name__ == "__main__":
    unittest.main()
