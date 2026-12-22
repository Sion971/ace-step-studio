"""The Studio's generation route: named fields in, named results out, the same engine code as the page's button."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import torch

from acestep.studio_api import generation as gen

# What the Studio sends (services/acestep.ts, buildGradioArgs), for a song with lyric timing.
STUDIO_REQUEST = {
    "captions": "A bright pop song", "lyrics": "[verse]\nla la la\n", "bpm": 0, "key_scale": "", "time_signature": "",
    "vocal_language": "en", "inference_steps": 8, "guidance_scale": 5, "random_seed_checkbox": False, "seed": "831001",
    "reference_audio": None, "audio_duration": 10, "batch_size_input": 1, "src_audio": None,
    "text2music_audio_code_string": "", "repainting_start": 0, "repainting_end": -1,
    "instruction_display_gen": "Fill the audio semantic mask based on the given conditions:", "audio_cover_strength": 1,
    "cover_noise_strength": 0, "task_type": "text2music", "no_fsq": False, "use_adg": False, "cfg_interval_start": 0,
    "cfg_interval_end": 1, "shift": 3, "infer_method": "ode", "sampler_mode": "euler", "scheduler_type": "linear",
    "velocity_norm_threshold": 0, "velocity_ema_factor": 0, "dcw_enabled": True, "dcw_mode": "double", "dcw_scaler": 0.05,
    "dcw_high_scaler": 0.02, "dcw_wavelet": "haar", "custom_timesteps": "", "audio_format": "wav",
    "mp3_bitrate": "128k", "mp3_sample_rate": 48000, "lm_temperature": 0.85, "think_checkbox": False,
    "lm_cfg_scale": 2, "lm_top_k": 0, "lm_top_p": 0.9, "lm_negative_prompt": "NO USER INPUT", "use_cot_metas": False,
    "use_cot_caption": False, "use_cot_language": False, "constrained_decoding_debug": False, "allow_lm_batch": True,
    "auto_score": False, "auto_lrc": True, "score_scale": 0.5, "lm_batch_chunk_size": 8, "track_name": None,
    "complete_track_classes": [], "enable_normalization": True, "normalization_db": -1, "fade_in_duration": 0,
    "fade_out_duration": 0, "latent_shift": 0, "latent_rescale": 1, "repaint_mode": "balanced", "repaint_strength": 0.5,
    "retake_variance": 0, "retake_seed": -1, "flow_edit_morph": False, "flow_edit_source_caption": "",
    "flow_edit_source_lyrics": "", "flow_edit_n_min": 0, "flow_edit_n_max": 1, "flow_edit_n_avg": 1,
    "autogen_checkbox": False,
}


class RequestTests(unittest.TestCase):
    def test_the_engine_gets_what_the_page_handed_it(self):
        # Measured with the page itself (gradio 6.2.0, @gradio/client as the Studio calls it): it hands the values on as
        # sent, but the retake seed as text (a Textbox) and the page's own state (no formatted caption, an empty queue).
        seen = {}

        def fake(dit_handler, llm_handler, **kw):
            seen.update(kw)
            yield ()

        with mock.patch.object(gen, "_batch_generation", return_value=fake):
            with self.assertRaises(gen.GenerationError):
                gen.run_generation("dit", "llm", dict(STUDIO_REQUEST, retake_seed=5))
        expected = dict(STUDIO_REQUEST, retake_seed="5", is_format_caption=False, current_batch_index=0,
                        total_batches=1, batch_queue={}, generation_params_state={})
        progress = seen.pop("progress")
        self.assertEqual(seen, expected)
        self.assertIsNone(progress(0.5, desc="x"))

    def test_a_missing_or_unknown_field_is_refused_by_name(self):
        body = dict(STUDIO_REQUEST)
        del body["shift"]
        body["shfit"] = 3
        with self.assertRaises(gen.RequestError) as e:
            gen.normalize_request(body)
        self.assertIn("shift", str(e.exception))
        self.assertIn("shfit", str(e.exception))

    def test_a_source_file_that_does_not_exist_is_refused(self):
        with self.assertRaises(gen.RequestError) as e:
            gen.normalize_request(dict(STUDIO_REQUEST, src_audio="/no/such/file.mp3"))
        self.assertIn("src_audio", str(e.exception))


class _FakeDit:
    """Enough of the DiT handler for the lyric timing pass."""

    def get_lyric_timestamp(self, **kw):
        return {"success": True, "lrc_text": "[00:01.00]la la la"}


def _fake_generate_music(dit_handler, llm_handler, params=None, config=None, progress=None):
    from acestep.inference import GenerationResult

    progress(0.5, desc="half")
    tensor = torch.zeros(2, 4800)
    extra = {"seed_value": "831001", "lm_metadata": {}, "time_costs": {"dit_total_time_cost": 1.5},
             "pred_latents": torch.zeros(1, 25, 8), "encoder_hidden_states": torch.zeros(1, 4, 8),
             "encoder_attention_mask": torch.ones(1, 4), "context_latents": torch.zeros(1, 25, 8),
             "lyric_token_idss": torch.zeros(1, 3, dtype=torch.long)}
    return GenerationResult(audios=[{"key": "song", "tensor": tensor, "sample_rate": 48000,
                                     "params": {"audio_codes": "<codes>"}}],
                            status_message="ok", extra_outputs=extra, success=True)


class RunThroughThePageCodeTests(unittest.TestCase):
    """The route drives the page's own generation code: its last output, read by name."""

    def test_files_details_seed_and_lyric_timing(self):
        from acestep.ui.gradio.events.results import generation_progress as gp

        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(gp, "DEFAULT_RESULTS_DIR", tmp), \
                mock.patch.object(gp, "generate_music", _fake_generate_music), \
                mock.patch.object(gp, "lrc_to_vtt_file", return_value=None), \
                mock.patch("acestep.core.generation.handler.small_gpu_stream.give_card_back_if_active"):
            out = gen.run_generation(_FakeDit(), None, dict(STUDIO_REQUEST))
            self.assertEqual(len(out["audio_paths"]), 1)
            self.assertTrue(out["audio_paths"][0].endswith("/song.wav"))
            self.assertTrue(Path(out["audio_paths"][0]).is_file())
            self.assertTrue(any(f.endswith("/song.json") for f in out["files"]))
        self.assertEqual(out["seed"], "831001")
        self.assertEqual(out["status"], "Generation Complete")
        self.assertIn("DiT", out["generation_info"])
        self.assertEqual(out["lrcs"], ["[00:01.00]la la la"])

    def test_a_failed_generation_raises_with_the_engine_status(self):
        from acestep.inference import GenerationResult
        from acestep.ui.gradio.events.results import generation_progress as gp

        failed = GenerationResult(audios=[], status_message="❌ Model not fully initialized", success=False)
        with mock.patch.object(gp, "generate_music", return_value=failed):
            with self.assertRaises(gen.GenerationError) as e:
                gen.run_generation(_FakeDit(), None, dict(STUDIO_REQUEST, auto_lrc=False))
        self.assertIn("Model not fully initialized", str(e.exception))


class RouteTests(unittest.TestCase):
    def _client(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        from acestep.studio_api.routes import router

        app = FastAPI()
        app.state.dit_handler = "dit"
        app.state.llm_handler = "llm"
        app.include_router(router)
        return TestClient(app)

    def _wait(self, client, task_id):
        import time

        for _ in range(200):
            r = client.get(f"/v1/studio/tasks/{task_id}")
            if r.json()["status"] != "running":
                return r
            time.sleep(0.01)
        self.fail("the task never finished")

    def test_post_starts_a_task_whose_result_is_named(self):
        result = {"audio_paths": ["/x/a.flac"], "files": ["/x/a.flac", "/x/a.json"], "generation_info": "i",
                  "status": "Generation Complete", "seed": "1", "lrcs": [], "scores": []}
        client = self._client()
        with mock.patch.object(gen, "run_generation", return_value=result) as run:
            r = client.post("/v1/studio/generate", json=STUDIO_REQUEST)
            self.assertEqual(r.status_code, 200)
            done = self._wait(client, r.json()["task_id"])
        self.assertEqual(done.json(), {"status": "succeeded", "result": result})
        self.assertEqual(run.call_args.args[:2], ("dit", "llm"))

    def test_the_engine_serves_it_beside_its_other_routes(self):
        from fastapi import FastAPI

        from acestep.ui.gradio.api.api_routes import setup_api_routes_to_app

        from acestep.studio_api.service_test import FakeDit, FakeLm

        app = FastAPI()
        setup_api_routes_to_app(app, FakeDit(), FakeLm())
        self.assertIn("/v1/studio/generate", app.openapi()["paths"])

    def test_a_bad_request_is_a_422_and_a_failed_generation_gives_its_message(self):
        client = self._client()
        r = client.post("/v1/studio/generate", json={"captions": "x"})
        self.assertEqual(r.status_code, 422)
        self.assertIn("lyrics", r.json()["detail"])
        with mock.patch.object(gen, "run_generation", side_effect=gen.GenerationError("❌ out of memory")):
            r = client.post("/v1/studio/generate", json=STUDIO_REQUEST)
            done = self._wait(client, r.json()["task_id"])
        self.assertEqual(done.json(), {"status": "failed", "error": "❌ out of memory"})
        self.assertEqual(client.get("/v1/studio/tasks/nope").status_code, 404)


if __name__ == "__main__":
    unittest.main()
