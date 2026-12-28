"""The language model's plan is decoded once per song, with only the parts of the model that this decoding uses.

In normal mode the whole DiT went to the card and back twice before every planned song: about 10 s on an RTX 5060.
"""

import copy
import unittest
from contextlib import contextmanager
from unittest.mock import patch

import torch

from acestep.core.generation.handler import init_service_offload_context as offload
from acestep.core.generation.handler import small_gpu_stream
from acestep.core.generation.handler.audio_codes import AudioCodesMixin
from acestep.core.generation.handler.conditioning_batch_test import _Host as _BatchHost
from acestep.core.generation.handler.conditioning_target import ConditioningTargetMixin
from acestep.core.generation.handler.conditioning_text import ConditioningTextMixin
from acestep.core.generation.handler.init_service_memory_basic import InitServiceMemoryBasicMixin
from acestep.core.generation.handler.init_service_memory_transfer import InitServiceMemoryTransferMixin
from acestep.models.common.modeling_acestep_v15_test import _build

CODES = "".join(f"<|audio_code_{n}|>" for n in (3, 1, 4, 1, 5, 9))
OTHER_CODES = "".join(f"<|audio_code_{n}|>" for n in (2, 7, 1))


class CodesOfAnAudioTests(unittest.TestCase):
    """Song analysis: the audio tokenizer runs through the streamed blocks, and no decode gives the card back afterwards.

    On a 2 GB card the engine kept 0.9 GB: Whisper ran out of memory and the stem separation went to the processor.
    """

    def _host(self, tokenize):
        host = AudioCodesMixin()
        host.device, host.silence_latent, host.vae = "cpu", None, object()
        host.model = type("Model", (), {"tokenize": staticmethod(tokenize)})()
        host.process_src_audio = lambda _file: torch.ones(2, 10)
        host.is_silence = lambda _audio: False
        host._encode_audio_to_latents = lambda _audio: torch.zeros(5, 64)

        @contextmanager
        def loaded(_name):
            yield

        host._load_model_context = loaded
        return host

    def test_the_card_is_given_back_once_the_codes_are_read(self):
        order = []

        def tokenize(*_args):
            order.append("codes")
            return None, torch.tensor([[7]]), None

        with patch.object(small_gpu_stream, "give_card_back_if_active", side_effect=lambda: order.append("card given back")):
            self.assertEqual(self._host(tokenize).convert_src_audio_to_codes("song.flac"), "<|audio_code_7|>")
        self.assertEqual(order, ["codes", "card given back"])

    def test_a_failure_gives_it_back_too(self):
        def tokenize(*_args):
            raise RuntimeError("no room")

        with patch.object(small_gpu_stream, "give_card_back_after_failure") as back:
            self.assertIn("no room", self._host(tokenize).convert_src_audio_to_codes("song.flac"))
        back.assert_called_once_with()


class _Host(InitServiceMemoryBasicMixin, InitServiceMemoryTransferMixin, offload.InitServiceOffloadContextMixin,
            AudioCodesMixin):
    """The real decoding and the real moves, on a small real model."""

    def __init__(self, model, device="cpu", dtype=torch.float32):
        self.model, self.device, self.dtype = model, device, dtype
        self.offload_to_cpu = self.offload_dit_to_cpu = True
        self.current_offload_cost = 0.0
        self.silence_latent = torch.zeros(1, 200, model.config.audio_acoustic_hidden_dim, device=device, dtype=dtype)

    def _device_type(self):
        return self.device


class _FakeCardHost(_Host):
    """Keeps the list of what goes to the "card" and comes back, without a card."""

    def __init__(self, model):
        super().__init__(model)
        self.on_card, self.moves = set(), []

    def _is_on_target_device(self, tensor, target_device):
        return id(tensor) in self.on_card

    def _release_system_memory(self):
        pass

    def _move(self, module, device, dtype):
        names = [n for n, m in self.model.named_modules() if m is module]
        self.moves.append(("load" if dtype is not None else "unload", names[0]))
        ids = {id(p) for p in module.parameters()}
        self.on_card = self.on_card | ids if dtype is not None else self.on_card - ids

    def _move_module_recursive(self, module, target_device, dtype=None, visited=None):
        self._move(module, target_device, dtype)

    def _recursive_to_device(self, model, device, dtype=None):
        self._move(model, device, dtype)


PARTS = ["tokenizer.quantizer", "detokenizer"]


class PartsOnTheCardTests(unittest.TestCase):
    def setUp(self):
        self.model = _build("xl_turbo")
        self.host = _FakeCardHost(self.model)

    def test_only_the_parts_that_decode_go_to_the_card_and_back(self):
        seen = []
        self.model.detokenizer.register_forward_pre_hook(lambda *_: seen.append(set(self.host.on_card)))
        self.assertIsNotNone(self.host._decode_audio_codes_to_latents(CODES))
        self.assertEqual(self.host.moves, [("load", p) for p in PARTS] + [("unload", p) for p in PARTS])
        self.assertTrue({id(p) for p in self.model.detokenizer.parameters()} <= seen[0])
        self.assertEqual(self.host.on_card, set())

    def test_the_parts_come_back_when_the_decoding_fails(self):
        with patch.object(self.model.detokenizer, "forward", side_effect=RuntimeError("out of memory")):
            with self.assertRaises(RuntimeError):
                self.host._decode_audio_codes_to_latents(CODES)
        self.assertEqual(self.host.on_card, set())

    def test_a_model_already_on_the_card_stays_there(self):
        self.host.on_card = {id(p) for p in self.model.parameters()}
        self.host._decode_audio_codes_to_latents(CODES)
        self.assertEqual(self.host.moves, [])

    def test_the_other_modes_go_through_the_model_as_before(self):
        # The flux mode works on the processor; a DiT kept on the card, or no offload at all, has nothing to move.
        cases = {
            "flux": lambda h: patch.object(offload.small_gpu_stream, "active", return_value=True),
            "kept on the card": lambda h: patch.object(h, "offload_dit_to_cpu", False),
            "no offload": lambda h: patch.object(h, "offload_to_cpu", False),
        }
        for name, mode in cases.items():
            with self.subTest(mode=name):
                host, asked = _FakeCardHost(self.model), []

                @contextmanager
                def whole(model_name):
                    asked.append(model_name)
                    yield

                with mode(host), patch.object(host, "_load_model_context", whole):
                    self.assertIsNotNone(host._decode_audio_codes_to_latents(CODES))
                self.assertEqual((asked, host.moves), (["model"], []))

    def test_the_latents_are_those_of_the_whole_model(self):
        plain = _Host(copy.deepcopy(self.model))
        plain.offload_to_cpu = False
        with torch.no_grad():
            expected = plain._decode_audio_codes_to_latents(CODES)
            got = _Host(self.model)._decode_audio_codes_to_latents(CODES)
        self.assertTrue(torch.equal(got, expected))


@unittest.skipUnless(torch.cuda.is_available(), "needs a CUDA card")
class RealCardTests(unittest.TestCase):
    def test_same_latents_as_with_the_whole_model_and_everything_comes_back(self):
        model = _build("xl_turbo").to(torch.bfloat16)
        host = _Host(model, "cuda", torch.bfloat16)
        with torch.inference_mode():
            with host._load_model_context("model"):
                expected = host._decode_audio_codes_to_latents(CODES).cpu()
            got = host._decode_audio_codes_to_latents(CODES)
        self.assertEqual(got.device.type, "cuda")
        self.assertTrue(torch.equal(got.cpu(), expected))
        self.assertEqual({t.device.type for t in [*model.parameters(), *model.buffers()]}, {"cpu"})


class _SongHost(ConditioningTargetMixin, ConditioningTextMixin, _BatchHost):
    """The real preparation of a song, with a decoding that counts its calls."""

    _prepare_text_conditioning_inputs = _BatchHost._prepare_text_conditioning_inputs

    def __init__(self):
        super().__init__()
        self.silence_latent = torch.zeros(1, 200, 4)
        self.decoded = []

    def _ensure_silence_latent_on_device(self):
        pass

    @contextmanager
    def _load_model_context(self, _name):
        yield

    def is_silence(self, _wav):
        return True

    def _decode_audio_codes_to_latents(self, codes):
        self.decoded.append(codes)
        frames = 5 * codes.count("<")
        return torch.arange(frames * 4, dtype=torch.float32).reshape(1, frames, 4) + len(codes)


class DecodedOnceTests(unittest.TestCase):
    def _prepare(self, host, hints):
        n = len(hints)
        return host._prepare_batch(
            captions=["c"] * n, lyrics=["l"] * n, target_wavs=torch.zeros(n, 2, 48000), metas=["m"] * n,
            audio_code_hints=hints)

    def test_the_plan_of_a_song_is_decoded_once(self):
        host = _SongHost()
        batch = self._prepare(host, [CODES])
        self.assertEqual(host.decoded, [CODES])
        frames = 5 * CODES.count("<")
        hints = batch["precomputed_lm_hints_25Hz"]
        self.assertTrue(torch.equal(hints[0, :frames], batch["target_latents"][0, :frames]))
        self.assertGreater(float(hints[0, :frames].sum()), 0)

    def test_each_song_keeps_its_own_plan(self):
        host = _SongHost()
        batch = self._prepare(host, [CODES, None, OTHER_CODES])
        self.assertEqual(host.decoded, [CODES, OTHER_CODES])
        hints = batch["precomputed_lm_hints_25Hz"]
        self.assertEqual(float(hints[0, 0, 0]), len(CODES))
        self.assertEqual(float(hints[1].abs().sum()), 0)
        self.assertEqual(float(hints[2, 0, 0]), len(OTHER_CODES))

    def test_the_next_generation_decodes_again(self):
        host = _SongHost()
        self._prepare(host, [CODES])
        self._prepare(host, [CODES])
        self.assertEqual(len(host.decoded), 2)


if __name__ == "__main__":
    unittest.main()
