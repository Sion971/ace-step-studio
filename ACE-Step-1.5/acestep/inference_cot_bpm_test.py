"""The tempo the LM chooses in its reasoning reaches the DiT when the caller sent bpm=0 ("auto").

ACE-Step Studio sends bpm=0 to mean "let the model choose". The LM then wrote a tempo
(say 100) in its reasoning, the key and the time signature reached the DiT, but its
text prompt said "bpm: N/A", because only bpm=None counted as unset.
"""

from __future__ import annotations

import tempfile
import unittest
from typing import Any
from unittest.mock import MagicMock, patch

import torch

from acestep.inference import GenerationConfig, GenerationParams, _update_metadata_from_lm, generate_music

LM_METADATA = {
    "bpm": 100,
    "caption": "A classic French chanson arrangement.",
    "duration": 149,
    "keyscale": "G minor",
    "vocal_language": "fr",
    "timesignature": "4",
}


class RecordingDitHandler:
    """Stub DiT handler that records the arguments it receives."""

    def __init__(self) -> None:
        self.lora_loaded = False
        self.use_lora = False
        self.lora_scale = 1.0
        self.kwargs: dict[str, Any] = {}

    def prepare_seeds(self, batch_size: int, seed: str, use_random_seed: bool) -> tuple[list[int], None]:
        return [42] * batch_size, None

    def generate_music(self, bpm: Any = None, key_scale: str = "", **kwargs: Any) -> dict[str, Any]:
        # generate_music keeps only the arguments named in this signature.
        self.kwargs = {"bpm": bpm, "key_scale": key_scale}
        return {
            "success": True,
            "status_message": "stub ok",
            "audios": [{"tensor": torch.zeros(2, 4800), "sample_rate": 48000}],
            "extra_outputs": {},
        }


class CotBpmReachesDitTests(unittest.TestCase):
    def _run(self, bpm: Any) -> RecordingDitHandler:
        dit = RecordingDitHandler()
        llm = MagicMock()
        llm.llm_initialized = True
        llm.generate_with_stop_condition.return_value = {
            "success": True,
            "metadata": dict(LM_METADATA),
            "audio_codes": "<|audio_code_1|><|audio_code_2|>",
            "extra_outputs": {},
        }
        params = GenerationParams(
            task_type="text2music",
            caption="1970s French chanson",
            lyrics="[Verse 1]\nSur le quai de la gare",
            vocal_language="fr",
            bpm=bpm,
            duration=149,
            thinking=True,
            seed=42,
        )
        config = GenerationConfig(batch_size=1, seeds=None, use_random_seed=False, audio_format="flac")
        with tempfile.TemporaryDirectory() as tmp, patch("acestep.inference.AudioSaver") as saver:
            saver.return_value.save_audio.return_value = f"{tmp}/out.flac"
            result = generate_music(dit, llm, params, config, save_dir=tmp)
        self.assertTrue(result.success, result.status_message)
        return dit

    def test_bpm_zero_means_auto_and_takes_the_lm_tempo(self) -> None:
        dit = self._run(0)
        self.assertEqual(dit.kwargs["bpm"], 100)
        self.assertEqual(dit.kwargs["key_scale"], "G minor")

    def test_bpm_none_takes_the_lm_tempo(self) -> None:
        self.assertEqual(self._run(None).kwargs["bpm"], 100)

    def test_a_tempo_chosen_by_the_user_is_kept(self) -> None:
        self.assertEqual(self._run(120).kwargs["bpm"], 120)


class UpdateMetadataFromLmTests(unittest.TestCase):
    def _bpm(self, bpm: Any, lm_bpm: Any = 100) -> Any:
        return _update_metadata_from_lm(
            metadata={"bpm": lm_bpm}, bpm=bpm, key_scale="", time_signature="",
            audio_duration=149, vocal_language="fr", caption="c", lyrics="l",
        )[0]

    def test_zero_negative_and_text_values_are_unset(self) -> None:
        for unset in (0, 0.0, -1, "0", "", "N/A", "auto"):
            with self.subTest(bpm=unset):
                self.assertEqual(self._bpm(unset), 100)

    def test_lm_without_a_tempo_leaves_zero_alone(self) -> None:
        self.assertEqual(self._bpm(0, lm_bpm="N/A"), 0)

    def test_user_tempo_wins_over_the_lm(self) -> None:
        self.assertEqual(self._bpm(90), 90)

    def test_a_tempo_sent_as_text_is_kept(self) -> None:
        # The HTTP API passes JSON values through as they come, so "120" can arrive as text.
        self.assertEqual(self._bpm("120"), "120")


if __name__ == "__main__":
    unittest.main()
