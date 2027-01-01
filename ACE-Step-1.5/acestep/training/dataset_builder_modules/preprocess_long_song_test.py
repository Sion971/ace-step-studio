"""A song longer than what the training takes: the tensors tell the truth about it, and its lyrics are not cut at 512 tokens."""
import contextlib
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

import torch

from acestep.training.dataset_builder_modules import preprocess
from acestep.training.dataset_builder_modules.models import AudioSample, DatasetMetadata
from acestep.training.dataset_builder_modules.preprocess_lyrics import encode_lyrics

RATE = 48000


class LongSongTests(unittest.TestCase):
    def prompt_and_file(self, seconds):
        """The prompt the text encoder gets for a song of 275 s of which `seconds` were read, and the tensors' metadata."""
        prompts, files = [], []
        self.lyrics = []
        builder = type("Builder", (preprocess.PreprocessMixin,), {})()
        builder.samples = [AudioSample(id="a", filename="a.mp3", caption="pop", lyrics="la", language="fr", duration=275, labeled=True)]
        builder.metadata = DatasetMetadata()
        model = torch.nn.Linear(1, 1)
        model.dtype = torch.float32
        handler = SimpleNamespace(model=model, vae=model, text_encoder=None, text_tokenizer=None, silence_latent=None,
                                  device="cpu", dtype=torch.float32, _load_model_context=lambda _n: contextlib.nullcontext())
        one = torch.zeros(1, 2, 1)

        def encode_text(_enc, _tok, prompt, *_):
            prompts.append(prompt)
            return one, one

        with tempfile.TemporaryDirectory() as out, \
                mock.patch.object(preprocess, "load_audio_stereo", return_value=(torch.zeros(2, seconds * RATE), RATE)), \
                mock.patch.object(preprocess, "tiled_vae_encode", return_value=one), \
                mock.patch.object(preprocess, "encode_text", encode_text), \
                mock.patch.object(preprocess, "encode_lyrics", lambda _enc, _tok, text, *_: (self.lyrics.append(text), (one, one))[1]), \
                mock.patch.object(preprocess, "run_encoder", return_value=(one, one)), \
                mock.patch.object(preprocess, "build_context_latents", return_value=one), \
                mock.patch.object(preprocess, "model_signature", return_value={}), \
                mock.patch.object(torch, "save", lambda data, _path: files.append(data)):
            _, status = builder.preprocess_to_tensors(handler, out)
        self.assertIn("1/1", status)
        return prompts[0], files[0]["metadata"]

    def test_the_length_told_is_the_length_heard(self):
        # "duration: 275 seconds" was learned with 240 s of music.
        prompt, metadata = self.prompt_and_file(240)
        self.assertIn("- duration: 240 seconds", prompt)
        self.assertEqual(metadata["duration"], 240)

    def test_the_lyrics_are_learned_with_their_language(self):
        self.prompt_and_file(240)
        self.assertEqual(self.lyrics, ["# Languages\nfr\n\n# Lyric\nla<|endoftext|>"])

    def test_the_dataset_keeps_the_length_of_the_file(self):
        self.assertIn("- duration: 275 seconds", self.prompt_and_file(275)[0])


class LyricsTests(unittest.TestCase):
    def encode(self, words):
        def tokenizer(text, max_length, truncation, padding=False, return_tensors=None):
            ids = list(range(1, len(text.split()) + 1))[:max_length]
            if return_tensors is None:
                return SimpleNamespace(input_ids=ids)
            pad = [0] * (max_length - len(ids)) if padding == "max_length" else []
            return SimpleNamespace(input_ids=torch.tensor([ids + pad]), attention_mask=torch.tensor([[1] * len(ids) + pad]))

        encoder = torch.nn.Module()
        encoder.embed_tokens = torch.nn.Embedding(5000, 1)
        hidden, mask = encode_lyrics(encoder, tokenizer, "la " * words, "cpu", torch.float32)
        self.assertEqual(hidden.shape[1], mask.shape[1])
        return hidden.shape[1], int(mask.sum())

    def test_long_lyrics_are_read_to_the_end_as_when_a_song_is_made(self):
        self.assertEqual(self.encode(700), (700, 700))
        self.assertEqual(self.encode(3000), (2048, 2048))

    def test_short_lyrics_take_the_room_they_took(self):
        self.assertEqual(self.encode(20), (512, 20))


if __name__ == "__main__":
    unittest.main()
