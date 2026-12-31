"""The Studio's generation route: named fields in, named results out."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import torch

from acestep.studio_api import generation as gen
from acestep.studio_api import song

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
        # Measured with the page itself (gradio 6.2.0, @gradio/client as the Studio called it): it handed the values on as
        # sent, but the retake seed as text (a Textbox).
        with mock.patch("acestep.studio_api.song.generate", return_value={}) as generate:
            gen.run_generation("dit", "llm", dict(STUDIO_REQUEST, retake_seed=5))
        generate.assert_called_once_with("dit", "llm", dict(STUDIO_REQUEST, retake_seed="5"))

    def test_a_missing_or_unknown_field_is_refused_by_name(self):
        body = dict(STUDIO_REQUEST)
        del body["shift"]
        body["shfit"] = 3
        with self.assertRaises(gen.RequestError) as e:
            gen.normalize_request(body)
        self.assertIn("shift", str(e.exception))
        self.assertIn("shfit", str(e.exception))

    def test_an_unknown_wavelet_is_refused_when_it_would_be_used(self):
        try:
            import pywt  # noqa: F401
        except ImportError:
            self.skipTest("PyWavelets is needed")
        with self.assertRaisesRegex(gen.RequestError, "unknown wavelet: nope"):
            gen.normalize_request(dict(STUDIO_REQUEST, dcw_enabled=True, dcw_wavelet="nope"))
        gen.normalize_request(dict(STUDIO_REQUEST, dcw_enabled=True, dcw_wavelet="sym8"))
        gen.normalize_request(dict(STUDIO_REQUEST, dcw_enabled=False, dcw_wavelet="nope"))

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


class SongTests(unittest.TestCase):
    """From the request to the files: ``song.generate``, the model aside."""

    def _run(self, generate_music, tmp="/nowhere", **request):
        with mock.patch.object(song, "DEFAULT_RESULTS_DIR", tmp), \
                mock.patch.object(song, "generate_music", generate_music), \
                mock.patch("acestep.core.generation.handler.small_gpu_stream.give_card_back_if_active") as given_back:
            out = gen.run_generation(_FakeDit(), None, dict(STUDIO_REQUEST, **request))
        return out, given_back

    def test_files_details_seed_and_lyric_timing(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, given_back = self._run(_fake_generate_music, tmp)
            self.assertEqual(len(out["audio_paths"]), 1)
            self.assertTrue(out["audio_paths"][0].endswith("/song.wav"))
            self.assertTrue(Path(out["audio_paths"][0]).is_file())
            self.assertTrue(any(f.endswith("/song.json") for f in out["files"]))
        self.assertEqual(out["seed"], "831001")
        self.assertEqual(out["status"], "Generation Complete")
        self.assertIn("DiT", out["generation_info"])
        self.assertEqual(out["lrcs"], ["[00:01.00]la la la"])
        self.assertEqual(out["scores"], ["Done!"])
        given_back.assert_called_once_with()  # the timing ran the DiT again

    def test_a_failed_generation_raises_with_the_engine_status(self):
        from acestep.inference import GenerationResult

        failed = GenerationResult(audios=[], status_message="❌ Model not fully initialized", success=False)
        with self.assertRaises(gen.GenerationError) as e:
            self._run(lambda *a, **k: failed, auto_lrc=False)
        self.assertIn("Model not fully initialized", str(e.exception))

    def test_a_failed_export_keeps_the_wav_and_says_so(self):
        from acestep.audio_utils import AudioExportDegradedError

        error = AudioExportDegradedError("no encoder", "/x/song.wav", "mp3")
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(song, "save_audio", side_effect=error):
            out, _ = self._run(_fake_generate_music, tmp, audio_format="mp3")
        self.assertEqual(out["audio_paths"], ["/x/song.wav"])
        self.assertIn("mp3 export unavailable", out["status"])

    def test_length_and_count_are_kept_within_the_card(self):
        seen = {}

        def generate_music(dit, llm, params, config, progress):
            seen.update(duration=params.duration, batch=config.batch_size)
            return _fake_generate_music(dit, llm, progress=progress)

        limits = SimpleNamespace(save_memory_mode=False, max_duration_with_lm=20, max_duration_without_lm=30,
                                 max_batch_size_with_lm=1, max_batch_size_without_lm=2, tier="t", gpu_memory_gb=4)
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(song, "get_global_gpu_config", return_value=limits):
            self._run(generate_music, tmp, audio_duration=99, batch_size_input=5)
        self.assertEqual(seen, {"duration": 30, "batch": 2})


class StopTests(unittest.TestCase):
    """A stop once the music is made: the song is not kept."""

    def _stopped(self, at):
        """Generate with a stop during ``at`` ("decode", "save", "timing"); returns what is left behind."""
        from acestep import cancel

        save_song = song.save_song

        def generate_music(*args, **kwargs):
            if at == "decode":
                cancel.request()
            return _fake_generate_music(*args, **kwargs)

        def saving(*args):
            if at == "save":
                cancel.request()
            return save_song(*args)

        class Dit(_FakeDit):
            model = SimpleNamespace(_cancel_generation=False)

            def get_lyric_timestamp(self, **kw):
                if at == "timing":
                    self.model._cancel_generation = cancel.request()
                self.timed = True
                return super().get_lyric_timestamp(**kw)

        dit = Dit()
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(song, "DEFAULT_RESULTS_DIR", tmp), \
                mock.patch.object(song, "generate_music", generate_music), mock.patch.object(song, "save_song", saving), \
                mock.patch("acestep.core.generation.handler.small_gpu_stream.give_card_back_if_active") as given_back:
            with self.assertRaisesRegex(InterruptedError, "Generation cancelled"):
                gen.run_generation(dit, None, dict(STUDIO_REQUEST))
            left = [str(f) for f in Path(tmp).rglob("*")]
        self.assertFalse(dit.model._cancel_generation)
        self.assertFalse(cancel.request())  # nothing in progress any more
        return left, given_back.called, hasattr(dit, "timed")

    def test_no_file_is_left(self):
        for at in ("decode", "save", "timing"):
            left, given_back, timed = self._stopped(at)
            self.assertEqual(left, [], at)
            self.assertEqual(timed, at == "timing", at)
            if at == "timing":
                self.assertTrue(given_back)  # the timing had put the DiT back on the card


class WithoutGradioTests(unittest.TestCase):
    def test_a_song_is_generated_without_loading_gradio(self):
        """In a process of its own, where importing gradio is an error."""
        script = """
import sys, tempfile
sys.modules["gradio"] = None
from unittest import mock
from acestep.studio_api import generation, generation_test as t, song
with tempfile.TemporaryDirectory() as tmp, mock.patch.object(song, "DEFAULT_RESULTS_DIR", tmp), \\
        mock.patch.object(song, "generate_music", t._fake_generate_music):
    out = generation.run_generation(t._FakeDit(), None, dict(t.STUDIO_REQUEST, auto_score=True))
print("STATUS", out["status"], len(out["audio_paths"]))
"""
        root = Path(__file__).resolve().parents[2]
        done = subprocess.run([sys.executable, "-c", script], cwd=root, capture_output=True, text=True, timeout=300)
        self.assertIn("STATUS Generation Complete 1", done.stdout, done.stderr[-2000:])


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
