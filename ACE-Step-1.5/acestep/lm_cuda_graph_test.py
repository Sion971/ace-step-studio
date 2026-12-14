"""Tests of the CUDA graph helper of the LM loops.

There is no card in the test environment: the graph itself cannot be captured here. What is checked is everything around
it: the static-cache step gives the logits of the usual step (the graph replays exactly that code), the check that
guards the switch, the fall-backs, and the loops giving the same tokens when the helper drives them.
"""

import contextlib
import unittest
from unittest.mock import MagicMock, patch

import torch

try:
    from transformers import Qwen3Config, Qwen3ForCausalLM, DynamicCache
    from acestep import lm_cuda_graph
    from acestep.llm_inference import LLMHandler
    _IMPORT_ERROR = None
except ImportError as exc:  # pragma: no cover - dependency guard
    lm_cuda_graph = None
    LLMHandler = None
    _IMPORT_ERROR = exc

EOS = 1


def _tiny_model():
    torch.manual_seed(11)
    config = Qwen3Config(
        vocab_size=64, hidden_size=32, intermediate_size=64, num_hidden_layers=2, num_attention_heads=4,
        num_key_value_heads=2, head_dim=8, max_position_embeddings=128,
    )
    model = Qwen3ForCausalLM(config)
    model.config._attn_implementation = "sdpa"
    return model.eval()


def _prompt(rows, length=7):
    torch.manual_seed(5)
    ids = torch.randint(10, 60, (rows, length))
    mask = torch.ones_like(ids)
    mask[0, :3] = 0  # the first row is left-padded
    return ids, mask


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class StaticStepTests(unittest.TestCase):
    def test_static_cache_step_gives_the_logits_of_the_usual_step(self):
        self._compare(window_step=None)

    def test_windows_of_a_few_positions_give_the_same_logits(self):
        self._compare(window_step=4)  # the 8 steps cross three windows

    def _compare(self, window_step):
        model = _tiny_model()
        ids, mask = _prompt(3)
        with torch.inference_mode():
            out = model(input_ids=ids, attention_mask=mask, use_cache=True)
            cache = out.past_key_values
            token = out.logits[:, -1, :].argmax(-1, keepdim=True)
            generated = torch.cat([ids, token], dim=1)
            mask = torch.cat([mask, torch.ones((3, 1), dtype=mask.dtype)], dim=1)
            decoder = lm_cuda_graph.GraphDecoder.build(
                model, cache, mask, token, max_new_tokens=9, capture=False, window_step=window_step)
            for _ in range(8):
                usual = model(input_ids=generated[:, -1:], attention_mask=mask, past_key_values=cache, use_cache=True)
                cache = usual.past_key_values
                graph = decoder.step(generated)
                self.assertTrue(
                    torch.allclose(usual.logits, graph.logits, atol=1e-4),
                    float((usual.logits - graph.logits).abs().max()),
                )
                token = usual.logits[:, -1, :].argmax(-1, keepdim=True)
                generated = torch.cat([generated, token], dim=1)
                mask = torch.cat([mask, torch.ones((3, 1), dtype=mask.dtype)], dim=1)
            if window_step:
                self.assertGreaterEqual(len(decoder.views), 2)

    def test_build_refuses_a_cache_that_does_not_match_the_mask(self):
        model = _tiny_model()
        ids, mask = _prompt(2)
        with torch.inference_mode():
            cache = model(input_ids=ids, attention_mask=mask, use_cache=True).past_key_values
            with self.assertRaises(RuntimeError):
                lm_cuda_graph.GraphDecoder.build(model, cache, mask, ids[:, -1:], 5, capture=False)  # mask too narrow


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class WindowFallbackTests(unittest.TestCase):
    def _decoder(self):
        model = _tiny_model()
        ids, mask = _prompt(2)
        with torch.inference_mode():
            out = model(input_ids=ids, attention_mask=mask, use_cache=True)
            token = out.logits[:, -1, :].argmax(-1, keepdim=True)
            generated = torch.cat([ids, token], dim=1)
            mask = torch.cat([mask, torch.ones((2, 1), dtype=mask.dtype)], dim=1)
            decoder = lm_cuda_graph.GraphDecoder.build(
                model, out.past_key_values, mask, token, max_new_tokens=9, capture=True, window_step=4)
        return model, decoder, generated, mask, out.past_key_values

    def test_a_failing_later_capture_leaves_the_steps_running_without_the_graph(self):
        model, decoder, generated, mask, cache = self._decoder()
        calls = []

        def capture(window, rows=False):
            calls.append(window)
            if len(calls) > 1:
                raise RuntimeError("no more graphs")

            class Graph:
                def replay(inner):
                    entry.logits.copy_(decoder._forward(window))

            entry = lm_cuda_graph._Captured(Graph(), torch.zeros(2, model.config.vocab_size))
            return entry

        decoder._capture = capture
        with torch.inference_mode():
            for _ in range(8):
                usual = model(input_ids=generated[:, -1:], attention_mask=mask, past_key_values=cache, use_cache=True)
                cache = usual.past_key_values
                result = decoder.step(generated)
                self.assertTrue(torch.allclose(usual.logits, result.logits, atol=1e-4))
                token = usual.logits[:, -1, :].argmax(-1, keepdim=True)
                generated = torch.cat([generated, token], dim=1)
                mask = torch.cat([mask, torch.ones((2, 1), dtype=mask.dtype)], dim=1)
        self.assertTrue(decoder.eager_only)
        self.assertGreater(decoder.eager_steps, 0)
        self.assertEqual(len(decoder.captured), 1)

    def test_a_failing_first_capture_is_raised_for_the_check_to_fall_back(self):
        model, decoder, generated, mask, cache = self._decoder()
        decoder._capture = MagicMock(side_effect=RuntimeError("cannot capture"))
        with torch.inference_mode(), self.assertRaises(RuntimeError):
            decoder.step(generated)


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class ReleaseTests(unittest.TestCase):
    def _ready(self):
        model = _tiny_model()
        ids, mask = _prompt(2)
        with torch.inference_mode():
            out = model(input_ids=ids, attention_mask=mask, use_cache=True)
            token = out.logits[:, -1, :].argmax(-1, keepdim=True)
            generated = torch.cat([ids, token], dim=1)
            mask = torch.cat([mask, torch.ones((2, 1), dtype=mask.dtype)], dim=1)
            graph = lm_cuda_graph.LmGraph(model, 12, capture=False, window_step=4)
            graph.end_step(out, mask, generated)
            usual = model(input_ids=generated[:, -1:], attention_mask=mask, past_key_values=out.past_key_values,
                          use_cache=True)
            graph.check(usual, generated)
            for _ in range(5):  # several windows
                generated = torch.cat([generated, token], dim=1)
                graph.step(generated)
        return graph

    def test_release_drops_the_buffers_and_the_graphs(self):
        import weakref
        graph = self._ready()
        decoder = graph.decoder
        keys = [weakref.ref(layer.keys) for layer in decoder.cache.layers]
        reset = MagicMock()
        decoder.captured[4] = lm_cuda_graph._Captured(MagicMock(reset=reset), torch.zeros(1))
        decoder.release()
        reset.assert_called_once()
        self.assertEqual(decoder.captured, {})
        self.assertEqual(decoder.views, {})
        self.assertIsNone(decoder.cache)
        self.assertTrue(all(ref() is None for ref in keys))

    def test_release_goes_on_when_a_graph_cannot_be_reset(self):
        graph = self._ready()
        decoder = graph.decoder
        decoder.captured[4] = lm_cuda_graph._Captured(MagicMock(reset=MagicMock(side_effect=RuntimeError("busy"))),
                                                      torch.zeros(1))
        decoder.release()
        self.assertEqual(decoder.captured, {})

    def test_close_releases_and_reports_the_memory_of_the_card(self):
        graph = self._ready()
        readings = iter([4000.0, 4400.0])
        with patch.object(lm_cuda_graph, "_card_mb", side_effect=lambda: next(readings)), \
                patch.object(lm_cuda_graph, "logger") as logger:
            graph.card_before = 3000.0
            graph.close()
        text = [call.args for call in logger.info.call_args_list]
        self.assertTrue(any("card memory" in args[0] and args[1:] == (3000.0, 4000.0, 4400.0) for args in text), text)
        self.assertIsNone(graph.decoder)
        self.assertEqual(graph.state, "off")


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class CheckTests(unittest.TestCase):
    def test_rounding_passes_and_damage_does_not(self):
        base = torch.randn(2, 64) * 5
        self.assertTrue(lm_cuda_graph.logits_match(base, base + 0.05)[0])
        self.assertFalse(lm_cuda_graph.logits_match(base, base + 3.0)[0])
        broken = base.clone()
        broken[0, 3] = float("nan")
        self.assertFalse(lm_cuda_graph.logits_match(base, broken)[0])
        broken[0, 3] = float("inf")
        self.assertFalse(lm_cuda_graph.logits_match(base, broken)[0])


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class CreateTests(unittest.TestCase):
    def test_switches_and_conditions(self):
        import os
        model = _tiny_model()
        with patch.dict("os.environ", {}, clear=False):
            os.environ.pop(lm_cuda_graph.ENV_GRAPH, None)
            with patch("torch.cuda.is_available", return_value=True):
                with patch.object(torch.version, "cuda", "13.0"):
                    self.assertIsNotNone(lm_cuda_graph.create(model, "cuda", 500))  # on for NVIDIA when unset
                with patch.object(torch.version, "cuda", None):
                    self.assertIsNone(lm_cuda_graph.create(model, "cuda", 500))  # off elsewhere (ROCm...)
        with patch.dict("os.environ", {lm_cuda_graph.ENV_GRAPH: "0"}), patch("torch.cuda.is_available", return_value=True):
            self.assertIsNone(lm_cuda_graph.create(model, "cuda", 500))
        with patch.dict("os.environ", {lm_cuda_graph.ENV_GRAPH: "1"}):
            self.assertIsNone(lm_cuda_graph.create(model, "cpu", 500))  # no card: nothing to capture
            with patch("torch.cuda.is_available", return_value=True):
                self.assertIsNotNone(lm_cuda_graph.create(model, "cuda", 500))
                self.assertIsNone(lm_cuda_graph.create(model, "cuda", 10))  # too short to pay back
                model.config._attn_implementation = "eager"
                self.assertIsNone(lm_cuda_graph.create(model, "cuda", 500))


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class StateMachineTests(unittest.TestCase):
    def _after_first_step(self):
        model = _tiny_model()
        ids, mask = _prompt(2)
        with torch.inference_mode():
            out = model(input_ids=ids, attention_mask=mask, use_cache=True)
            token = out.logits[:, -1, :].argmax(-1, keepdim=True)
            generated = torch.cat([ids, token], dim=1)
            mask = torch.cat([mask, torch.ones((2, 1), dtype=mask.dtype)], dim=1)
            graph = lm_cuda_graph.LmGraph(model, 12, capture=False)
            graph.end_step(out, mask, generated)
            usual = model(input_ids=generated[:, -1:], attention_mask=mask, past_key_values=out.past_key_values,
                          use_cache=True)
        return graph, usual, generated

    def test_good_check_makes_the_graph_ready(self):
        graph, usual, generated = self._after_first_step()
        self.assertTrue(graph.checking)
        with torch.inference_mode():
            graph.check(usual, generated)
        self.assertTrue(graph.ready)

    def test_wrong_logits_switch_the_graph_off(self):
        graph, usual, generated = self._after_first_step()
        usual.logits = usual.logits + 5.0
        with torch.inference_mode():
            graph.check(usual, generated)
        self.assertEqual(graph.state, "off")
        self.assertFalse(graph.ready)

    def test_failing_build_switches_the_graph_off(self):
        model = _tiny_model()
        graph = lm_cuda_graph.LmGraph(model, 12, capture=False)
        ids, mask = _prompt(2)
        graph.end_step(MagicMock(past_key_values=object()), mask, ids)  # a cache without per-layer storage
        self.assertEqual(graph.state, "off")

    def test_failing_step_during_the_check_switches_the_graph_off(self):
        graph, usual, generated = self._after_first_step()
        graph.decoder.step = MagicMock(side_effect=RuntimeError("capture failed"))
        graph.check(usual, generated)
        self.assertEqual(graph.state, "off")


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class LoopTests(unittest.TestCase):
    """The loops give the same tokens whether the helper drives the steps after the check or not."""

    def _handler(self):
        handler = LLMHandler()
        handler.llm = _tiny_model()
        handler.device = "cpu"
        handler.disable_tqdm = True
        tokenizer = MagicMock()
        tokenizer.eos_token_id = EOS
        tokenizer.pad_token_id = EOS
        handler.llm_tokenizer = tokenizer
        return handler

    def _run(self, kind, with_graph):
        handler = self._handler()
        made = []

        def create(model, device, max_new_tokens):
            if not with_graph:
                return None
            graph = lm_cuda_graph.LmGraph(model, max_new_tokens, capture=False, window_step=4)
            made.append(graph)
            return graph

        ids, mask = _prompt(2 if kind == "plain" else 4)
        with patch.object(lm_cuda_graph, "create", create), torch.inference_mode():
            if kind == "plain":
                out = handler._generate_with_constrained_decoding(
                    input_ids=ids, attention_mask=mask, max_new_tokens=14, temperature=0.0, top_k=None, top_p=None,
                    repetition_penalty=1.0, pad_token_id=EOS, streamer=None, constrained_processor=None)
            else:
                out = handler._generate_with_cfg_custom(
                    batch_input_ids=ids, batch_attention_mask=mask, max_new_tokens=14, temperature=0.0,
                    cfg_scale=1.5, top_k=None, top_p=None, repetition_penalty=1.0, pad_token_id=EOS, streamer=None,
                    constrained_processor=None)
        return out.tolist(), made

    def test_plain_loop(self):
        usual, _ = self._run("plain", False)
        driven, made = self._run("plain", True)
        self.assertEqual(usual, driven)
        self.assertEqual(len(made), 1)
        self.assertEqual(made[0].state, "off")  # closed at the end of the generation

    def test_cfg_loop(self):
        usual, _ = self._run("cfg", False)
        driven, made = self._run("cfg", True)
        self.assertEqual(usual, driven)
        self.assertEqual(len(made), 1)

    def test_the_graph_really_drove_the_steps(self):
        states = []
        original = lm_cuda_graph.LmGraph.step

        def spy(self, generated_ids, rows=False):
            states.append(self.state)
            return original(self, generated_ids, rows)

        with patch.object(lm_cuda_graph.LmGraph, "step", spy):
            self._run("cfg", True)
        self.assertGreater(len(states), 3)
        self.assertEqual(set(states), {"ready"})


ALLOWED = [EOS] + list(range(20, 52))  # the "audio codes" of the tiny model, and its end token


class _CodesProcessor:
    """Stands for the constrained processor in its audio-code phase: only ALLOWED can be sampled."""

    def __init__(self, vocab=64):
        from acestep.constrained_logits_processor import FSMState

        self.state = FSMState.CODES_GENERATION
        self.non_audio_code_mask = torch.full((1, vocab), float("-inf"))
        self.non_audio_code_mask[0, ALLOWED] = 0
        self.seen = []

    def __call__(self, input_ids, scores):
        return scores + self.non_audio_code_mask.to(scores.dtype)

    def update_state(self, token_id):
        self.seen.append(token_id)


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class HeadRowsTests(unittest.TestCase):
    """Audio-code phase: the output layer on the allowed rows only, -inf elsewhere, the same scores on those rows."""

    def test_rows_step_gives_the_scores_of_the_allowed_rows_and_minus_inf_elsewhere(self):
        model = _tiny_model()
        ids, mask = _prompt(2)
        rows = torch.tensor(ALLOWED)
        others = torch.tensor([t for t in range(64) if t not in ALLOWED])
        with torch.inference_mode():
            out = model(input_ids=ids, attention_mask=mask, use_cache=True)
            cache = out.past_key_values
            token = out.logits[:, -1, :].argmax(-1, keepdim=True)
            generated = torch.cat([ids, token], dim=1)
            mask = torch.cat([mask, torch.ones((2, 1), dtype=mask.dtype)], dim=1)
            decoder = lm_cuda_graph.GraphDecoder.build(model, cache, mask, token, 9, capture=False, window_step=4)
            decoder.set_head_rows(rows)
            for step in range(8):
                usual = model(input_ids=generated[:, -1:], attention_mask=mask, past_key_values=cache, use_cache=True)
                cache = usual.past_key_values
                result = decoder.step(generated, rows=step % 3 != 2)  # the whole layer now and then, as the loop may ask
                if step % 3 != 2:
                    self.assertTrue(torch.allclose(usual.logits[:, :, rows], result.logits[:, :, rows], atol=1e-4))
                    self.assertTrue(bool(torch.isneginf(result.logits[:, :, others]).all()))
                else:
                    self.assertTrue(torch.allclose(usual.logits, result.logits, atol=1e-4))
                token = usual.logits[:, -1, rows].argmax(-1, keepdim=True)
                token = rows[token]
                generated = torch.cat([generated, token], dim=1)
                mask = torch.cat([mask, torch.ones((2, 1), dtype=mask.dtype)], dim=1)
        self.assertEqual(tuple(decoder.head_weight.shape), (len(ALLOWED), 32))
        decoder.release()
        self.assertIsNone(decoder.head_weight)

    def test_models_whose_layer_cannot_be_cut_keep_the_whole_layer(self):
        model = _tiny_model()
        self.assertIsNone(lm_cuda_graph.head_rows_problem(model))
        model.lm_head.bias = torch.nn.Parameter(torch.zeros(64))
        self.assertIn("bias", lm_cuda_graph.head_rows_problem(model))
        self.assertIsNotNone(lm_cuda_graph.head_rows_problem(MagicMock(spec=[])))

    def test_the_variable_turns_the_rows_off(self):
        graph = lm_cuda_graph.LmGraph(_tiny_model(), 12, capture=False)
        with patch.dict("os.environ", {"ACESTEP_LM_HEAD_ROWS": "0"}):
            graph.set_head_rows(torch.tensor(ALLOWED))
        self.assertIsNone(graph.head_rows)
        graph.set_head_rows(torch.tensor(ALLOWED))
        self.assertIsNotNone(graph.head_rows)

    def test_the_check_compares_the_allowed_rows_only(self):
        model = _tiny_model()
        ids, mask = _prompt(2)
        with torch.inference_mode():
            out = model(input_ids=ids, attention_mask=mask, use_cache=True)
            token = out.logits[:, -1, :].argmax(-1, keepdim=True)
            generated = torch.cat([ids, token], dim=1)
            mask = torch.cat([mask, torch.ones((2, 1), dtype=mask.dtype)], dim=1)
            graph = lm_cuda_graph.LmGraph(model, 12, capture=False)
            graph.set_head_rows(torch.tensor(ALLOWED))
            graph.end_step(out, mask, generated)
            usual = model(input_ids=generated[:, -1:], attention_mask=mask, past_key_values=out.past_key_values,
                          use_cache=True)
            graph.check(usual, generated, rows=True)
        self.assertTrue(graph.ready)


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class HeadRowsLoopTests(LoopTests):
    """Both loops in the audio-code phase give the same tokens with the graph (rows of the layer) and without it."""

    def _run_codes(self, kind, with_graph):
        handler = self._handler()
        made, processor = [], _CodesProcessor()

        def create(model, device, max_new_tokens):
            if not with_graph:
                return None
            graph = lm_cuda_graph.LmGraph(model, max_new_tokens, capture=False, window_step=4)
            made.append(graph)
            return graph

        ids, mask = _prompt(2 if kind == "plain" else 4)
        with patch.object(lm_cuda_graph, "create", create), torch.inference_mode():
            if kind == "plain":
                out = handler._generate_with_constrained_decoding(
                    input_ids=ids, attention_mask=mask, max_new_tokens=14, temperature=0.0, top_k=None, top_p=None,
                    repetition_penalty=1.0, pad_token_id=EOS, streamer=None, constrained_processor=processor)
            else:
                out = handler._generate_with_cfg_custom(
                    batch_input_ids=ids, batch_attention_mask=mask, max_new_tokens=14, temperature=0.0,
                    cfg_scale=1.5, top_k=None, top_p=None, repetition_penalty=1.0, pad_token_id=EOS, streamer=None,
                    constrained_processor=processor)
        return out.tolist(), made, processor

    def _same(self, kind):
        rows_used = []
        original = lm_cuda_graph.GraphDecoder.step

        def spy(self, generated_ids, rows=False):
            result = original(self, generated_ids, rows)
            rows_used.append(self.head_weight is not None and rows)
            return result

        usual, _, p1 = self._run_codes(kind, False)
        with patch.object(lm_cuda_graph.GraphDecoder, "step", spy):
            driven, made, p2 = self._run_codes(kind, True)
        self.assertEqual(usual, driven)
        self.assertEqual(p1.seen, p2.seen)
        self.assertTrue(all(t in ALLOWED for t in p2.seen))
        self.assertGreater(len(rows_used), 3)
        self.assertTrue(all(rows_used))

    def test_plain_loop_codes(self):
        self._same("plain")

    def test_cfg_loop_codes(self):
        self._same("cfg")


class SideStreamTests(unittest.TestCase):
    def test_every_capture_reuses_one_stream_per_card(self):
        made = []
        with patch.object(lm_cuda_graph, "_side_streams", {}), \
                patch.object(lm_cuda_graph.torch.cuda, "current_device", return_value=0), \
                patch.object(lm_cuda_graph.torch.cuda, "Stream", side_effect=lambda: made.append(1) or object()):
            first = lm_cuda_graph._side_stream()
            for _ in range(5):
                self.assertIs(lm_cuda_graph._side_stream(), first)
        self.assertEqual(len(made), 1)

    def test_another_card_gets_its_own_stream(self):
        with patch.object(lm_cuda_graph, "_side_streams", {}), \
                patch.object(lm_cuda_graph.torch.cuda, "Stream", side_effect=lambda: object()):
            with patch.object(lm_cuda_graph.torch.cuda, "current_device", return_value=0):
                a = lm_cuda_graph._side_stream()
            with patch.object(lm_cuda_graph.torch.cuda, "current_device", return_value=1):
                b = lm_cuda_graph._side_stream()
        self.assertIsNot(a, b)


class _FakeStream:
    def wait_stream(self, other):
        pass


@unittest.skipIf(_IMPORT_ERROR is not None, f"dependencies missing: {_IMPORT_ERROR}")
class CaptureWarmUpTests(unittest.TestCase):
    """The capture runs a few warm-up steps first. Here the card calls are stand-ins, so they run as plain steps."""

    def _capture_at_the_end_of_a_window(self):
        model = _tiny_model()
        ids, mask = _prompt(2)  # 7 prompt tokens + the first sampled one: the next token goes to position 7
        with torch.inference_mode():
            out = model(input_ids=ids, attention_mask=mask, use_cache=True)
            token = out.logits[:, -1, :].argmax(-1, keepdim=True)
            mask = torch.cat([mask, torch.ones((2, 1), dtype=mask.dtype)], dim=1)
            decoder = lm_cuda_graph.GraphDecoder.build(
                model, out.past_key_values, mask, token, max_new_tokens=9, capture=True, window_step=4)
            window = decoder._window()
            self.assertEqual(window - decoder.next_position, 1)  # the last position of the window 0..7
            cuda = lm_cuda_graph.torch.cuda
            with patch.object(lm_cuda_graph, "_side_stream", return_value=_FakeStream()), \
                    patch.object(cuda, "stream", side_effect=lambda s: contextlib.nullcontext()), \
                    patch.object(cuda, "current_stream", return_value=_FakeStream()), \
                    patch.object(cuda, "synchronize"), \
                    patch.object(cuda, "CUDAGraph", MagicMock), \
                    patch.object(cuda, "graph", side_effect=lambda g: contextlib.nullcontext()):
                position = int(decoder.position)
                decoder._capture(window)
        return decoder, window, position

    def test_the_warm_up_stays_inside_the_window_of_the_graph(self):
        # Song 03 of the ACE Music benchmark, seed 20261178: its audio-code prompt ended two positions before the end
        # of a window, the warm-up steps wrote past it and the card stopped on a device-side assert.
        self._capture_at_the_end_of_a_window()

    def test_the_warm_up_writes_only_the_position_of_the_step(self):
        decoder, window, position = self._capture_at_the_end_of_a_window()
        keys = decoder.cache.layers[0].keys
        self.assertTrue(torch.all(keys[:, :, window:] == 0))  # nothing past the window


if __name__ == "__main__":
    unittest.main()
