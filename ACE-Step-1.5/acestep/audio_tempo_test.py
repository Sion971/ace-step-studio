"""The tempo is measured in the audio; the language model's figure only settles between a tempo and its double."""
import tempfile
import tracemalloc
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf
import torch
from scipy import signal

from acestep import audio_tempo
from acestep.audio_tempo import Tempo, bpm_of, choose_bpm, measure, measure_file

RATE = audio_tempo.RATE


def drums(bpm: float, seconds: float = 40.0) -> np.ndarray:
    """Kick on 1 and 3, snare on 2 and 4, eighth-note hats, the hits a few milliseconds off as played by hand."""
    rng = np.random.default_rng(0)
    audio = rng.normal(0, 0.002, int(seconds * RATE))

    def hit(at, sound):
        start = max(0, int((at + rng.normal(0, 0.005)) * RATE))
        part = sound[: max(0, len(audio) - start)]
        audio[start:start + len(part)] += part

    t = np.arange(int(0.2 * RATE)) / RATE
    kick = 0.8 * np.sin(2 * np.pi * 55 * t) * np.exp(-t / 0.07)
    beat = 60 / bpm
    for i in range(int(seconds / beat)):
        hit(i * beat, kick if i % 2 == 0 else 0.3 * rng.normal(0, 1, len(t)) * np.exp(-t / 0.05))
        for half in (0, beat / 2):
            hit(i * beat + half, 0.1 * np.diff(rng.normal(0, 1, len(t)), prepend=0) * np.exp(-t / 0.01))
    return audio


class MeasureTests(unittest.TestCase):
    def test_finds_the_tempo_of_a_steady_song(self):
        for bpm in (76, 97.5, 120, 138):
            with self.subTest(bpm=bpm):
                found = measure(drums(bpm))
                self.assertAlmostEqual(found.bpm, bpm, delta=1)

    def test_says_nothing_without_a_pulse(self):
        rng = np.random.default_rng(1)
        self.assertIsNone(measure(np.zeros(20 * RATE)))
        self.assertIsNone(measure(rng.normal(0, 0.1, 30 * RATE)))
        self.assertIsNone(measure(drums(120, seconds=2)))

    def test_reads_a_file_and_never_raises(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "song.wav"
            sf.write(path, np.stack([drums(100)] * 2, axis=1), RATE)
            self.assertAlmostEqual(measure_file(str(path)).bpm, 100, delta=1)
            self.assertIsNone(measure_file(str(Path(folder) / "missing.wav")))

    def test_takes_little_new_memory(self):
        """Each new page of memory took 0.1 ms on a computer short of RAM: 500 MB of them made 1 s of work last 13."""
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "song.wav"
            song = signal.resample_poly(drums(100, seconds=240), 320, 147).astype(np.float32)
            sf.write(path, np.stack([song] * 2, axis=1), 48000)
            del song
            measure_file(str(path))  # the modules and the tables are loaded
            tracemalloc.start()
            try:
                self.assertAlmostEqual(measure_file(str(path)).bpm, 100, delta=1)
                peak = tracemalloc.get_traced_memory()[1]
            finally:
                tracemalloc.stop()
        self.assertLess(peak / 1e6, 60)

    def test_reading_in_pieces_changes_nothing(self):
        rng = np.random.default_rng(3)
        for rate in (48000, 44100, 22050, 32000, 8000):
            with self.subTest(rate=rate), tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "song.wav"
                song = rng.normal(0, 0.1, (int(25.3 * rate), 2)).astype(np.float32)
                sf.write(path, song, rate, subtype="FLOAT")
                common = np.gcd(rate, RATE)
                whole = signal.resample_poly(song.mean(1), RATE // common, rate // common)
                read = audio_tempo._read_mono(str(path))
                self.assertEqual(len(read), len(whole))
                np.testing.assert_allclose(read, whole, atol=1e-5)

    def test_needs_neither_torchcodec_nor_ffmpeg(self):
        """As on a computer without them (GitHub's, or Windows without ffmpeg): soundfile reads the usual formats."""
        with tempfile.TemporaryDirectory() as folder, patch(
                "acestep.training.dataset_builder_modules.preprocess_audio.load_audio_stereo",
                side_effect=RuntimeError("Could not decode")):
            for name in ("song.wav", "song.flac", "song.mp3"):
                with self.subTest(name=name):
                    path = Path(folder) / name
                    sf.write(path, np.stack([signal.resample_poly(drums(100), 320, 147)] * 2, axis=1), 48000)
                    self.assertAlmostEqual(measure_file(str(path)).bpm, 100, delta=1)

    def test_the_other_reader_takes_what_soundfile_cannot(self):
        with patch("soundfile.read", side_effect=RuntimeError("Format not recognised")), patch(
                "acestep.training.dataset_builder_modules.preprocess_audio.load_audio_stereo",
                return_value=(torch.from_numpy(np.stack([drums(100)] * 2)), RATE)) as other:
            self.assertAlmostEqual(measure_file("/song.m4a").bpm, 100, delta=1)
        other.assert_called_once()


class ChoiceTests(unittest.TestCase):
    def test_the_measure_wins(self):
        self.assertEqual(choose_bpm(Tempo(99.6, 0.5), 131), 100)
        self.assertEqual(choose_bpm(Tempo(99.6, 0.5), None), 100)

    def test_the_guess_settles_between_a_tempo_and_its_double(self):
        self.assertEqual(choose_bpm(Tempo(151.8, 0.5), 76), 76)
        self.assertEqual(choose_bpm(Tempo(85.2, 0.5), 170), 170)

    def test_the_guess_tells_a_fast_waltz_from_its_bars(self):
        self.assertEqual(choose_bpm(Tempo(57.8, 0.6), 174), 173)

    def test_an_extreme_guess_settles_nothing(self):
        self.assertEqual(choose_bpm(Tempo(99.6, 0.5), 199), 100)  # a gentle ballad labelled 199
        self.assertEqual(choose_bpm(Tempo(75.0, 0.5), 300), 75)
        self.assertEqual(choose_bpm(Tempo(80.0, 0.28), 40), 80)  # heard on a real song: 40 was kept

    def test_without_a_measure_the_guess_stays_unless_it_is_a_bound(self):
        self.assertEqual(choose_bpm(None, 88), 88)
        self.assertIsNone(choose_bpm(None, 300))
        self.assertIsNone(choose_bpm(None, 30))
        self.assertIsNone(choose_bpm(None, None))
        self.assertIsNone(choose_bpm(None, "N/A"))

    def test_bpm_of_measures_the_file(self):
        with patch.object(audio_tempo, "measure_file", return_value=Tempo(75.2, 0.4)) as measured:
            self.assertEqual(bpm_of("/a.flac", 300), 75)
        measured.assert_called_once_with("/a.flac")


class LabellingTests(unittest.TestCase):
    """Dataset labelling writes the measured tempo, in both ways of labelling, and leaves one already given."""

    def _label(self, bpm=None, **options):
        from types import SimpleNamespace

        from acestep.training.dataset_builder import DatasetBuilder
        from acestep.training.dataset_builder_modules.models import AudioSample

        builder = DatasetBuilder()
        builder.samples = [AudioSample(audio_path="/a.flac", filename="a.flac", raw_lyrics="la", bpm=bpm, is_instrumental=False)]
        lm = SimpleNamespace(understand_audio_from_codes=lambda **k: ({"caption": "ballad", "bpm": 199}, "ok"))
        formatted = SimpleNamespace(success=True, caption="ballad", lyrics="la", bpm=199, keyscale="", timesignature="4", language="en")
        with patch("acestep.training.dataset_builder_modules.label_single.get_audio_codes", return_value="<|audio_code_1|>"), \
                patch("acestep.inference.format_sample", return_value=formatted), \
                patch.object(audio_tempo, "measure_file", return_value=Tempo(99.6, 0.5)):
            sample, status = builder.label_sample(0, object(), lm, **options)
        self.assertTrue(status.startswith("✅"), status)
        return sample.bpm

    def test_the_measured_tempo_is_written(self):
        self.assertEqual(self._label(), 100)
        self.assertEqual(self._label(format_lyrics=True), 100)

    def test_a_tempo_already_given_or_not_asked_for_is_left(self):
        self.assertEqual(self._label(bpm=88), 88)
        self.assertIsNone(self._label(skip_metas=True))


if __name__ == "__main__":
    unittest.main()
