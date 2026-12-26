"""A stop is heard at every stage of a song: the plan, the audio decoding, the saving (it was in the diffusion only)."""
import threading
import types
import unittest
from unittest import mock

import torch

from acestep import cancel
from acestep.core.generation.handler.vae_decode_test_helpers import _ChunksHost
from acestep.inference import GenerationConfig, GenerationParams, generate_music
from acestep.llm_decode_equivalence_test import EOS, _handler, _prompt
from acestep.llm_inference import LLMHandler


class RequestTests(unittest.TestCase):
    def test_stops_the_song_in_progress_and_no_other(self):
        self.assertFalse(cancel.request())  # none in progress
        with cancel.song():
            cancel.check()
            self.assertTrue(cancel.request())
            for _ in range(2):  # a stop swallowed on the way is raised again at the next stage
                with self.assertRaisesRegex(InterruptedError, "Generation cancelled"):
                    cancel.check()
        cancel.check()
        with cancel.song():
            cancel.check()

    def test_work_on_another_thread_goes_on(self):
        seen = []
        with cancel.song():
            cancel.request()
            other = threading.Thread(target=lambda: seen.append(cancel.requested()))
            other.start()
            other.join()
        self.assertEqual(seen, [False])


class RouteTests(unittest.TestCase):
    def test_the_route_reaches_a_song_that_is_not_in_the_diffusion(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        from acestep.ui.gradio.api.api_routes import router

        app = FastAPI()
        app.include_router(router)
        client = TestClient(app)
        app.state.dit_handler = types.SimpleNamespace(model=None)  # being swapped for another one
        self.assertFalse(client.post("/v1/cancel").json()["data"]["cancelled"])
        with cancel.song():
            self.assertTrue(client.post("/v1/cancel").json()["data"]["cancelled"])
            self.assertTrue(cancel.requested())


class LanguageModelTests(unittest.TestCase):
    def _loop(self, name, steps_before_the_stop=3, **kwargs):
        """Run a decoding loop on a small model that receives the stop during a step; returns the number of steps done."""
        handler, done = _handler(), []
        forward = handler.llm.forward

        def counted(*args, **kw):
            done.append(1)
            if len(done) == steps_before_the_stop:
                cancel.request()
            return forward(*args, **kw)

        handler.llm.forward = counted
        with cancel.song(), self.assertRaises(InterruptedError):
            getattr(handler, name)(max_new_tokens=40, temperature=1.0, top_k=None, top_p=None, repetition_penalty=1.0,
                                   pad_token_id=EOS, streamer=None, constrained_processor=_NeverEnds(), **kwargs)
        return len(done)

    def test_the_plan_stops_at_the_next_token(self):
        self.assertEqual(self._loop("_generate_with_constrained_decoding", input_ids=_prompt(1), attention_mask=None), 3)

    def test_the_audio_codes_stop_at_the_next_token(self):
        self.assertEqual(self._loop("_generate_with_cfg_custom", batch_input_ids=_prompt(2), batch_attention_mask=None,
                                    cfg_scale=2.0), 3)

    def test_the_graphs_are_released(self):
        graph = mock.Mock(ready=False)
        with mock.patch("acestep.llm_inference.lm_cuda_graph.create", return_value=graph):
            self._loop("_generate_with_cfg_custom", batch_input_ids=_prompt(2), batch_attention_mask=None, cfg_scale=2.0)
        graph.close.assert_called_once_with()

    def test_a_stop_is_no_error_of_the_model(self):
        for batch in (1, 2):
            handler = LLMHandler()
            handler.llm_initialized, handler.llm_backend = True, "pt"
            handler.llm, handler.llm_tokenizer = object(), object()
            with mock.patch.object(handler, "_run_pt", side_effect=InterruptedError("Generation cancelled")), \
                    mock.patch.object(handler, "build_formatted_prompt_with_cot", return_value="prompt"), \
                    self.assertRaises(InterruptedError):
                handler.generate_with_stop_condition(caption="gospel", lyrics="la", infer_type="llm_dit", batch_size=batch,
                                                     seeds=[1, 2][:batch], use_cot_metas=False, user_metadata={"bpm": "90"})


class _NeverEnds:
    """A constrained processor that forbids the end."""

    state = non_audio_code_mask = None

    def __call__(self, input_ids, scores):
        scores = scores.clone()
        scores[:, EOS] = float("-inf")
        return scores

    def update_state(self, token):
        pass


class PipelineTests(unittest.TestCase):
    def _generate(self, plan):
        dit = mock.Mock(lora_loaded=False)
        dit.prepare_seeds.return_value = ([42], None)
        llm = mock.Mock(llm_initialized=True)
        llm.generate_with_stop_condition.side_effect = plan
        params = GenerationParams(task_type="text2music", caption="c", lyrics="l", duration=10, thinking=True, seed=42)
        with cancel.song():
            return generate_music(dit, llm, params, GenerationConfig(batch_size=1), save_dir=None), dit

    def test_a_stop_during_the_plan_never_reaches_the_dit(self):
        def interrupted(**_):
            raise InterruptedError("Generation cancelled")

        def finished_all_the_same(**_):  # vLLM and MLX: their loops are not ours
            cancel.request()
            return {"success": True, "metadata": {}, "audio_codes": "<|audio_code_1|>", "extra_outputs": {}}

        for plan in (interrupted, finished_all_the_same):
            result, dit = self._generate(plan)
            self.assertFalse(result.success)
            self.assertEqual(result.status_message, "Error: Generation cancelled")
            dit.generate_music.assert_not_called()


class AudioDecodingTests(unittest.TestCase):
    def test_the_decoding_stops_at_the_next_tile(self):
        for name, args in (("_tiled_decode_gpu", (8, 2, 5)), ("_tiled_decode_offload_cpu", (1, 40, 8, 2, 5))):
            host, done = _ChunksHost(), []
            decode = host.vae.decode

            def counted(latents):
                done.append(1)
                if len(done) == 2:
                    cancel.request()
                return decode(latents)

            host.vae = types.SimpleNamespace(decode=counted)
            with cancel.song(), self.assertRaises(InterruptedError):
                getattr(host, name)(torch.zeros(1, 4, 40), *args)
            self.assertEqual(len(done), 2, name)


if __name__ == "__main__":
    unittest.main()
