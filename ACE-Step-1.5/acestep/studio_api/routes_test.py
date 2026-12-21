"""The Studio's routes for the model, the LoRA and the audio analysis."""
import tempfile
import time
import unittest
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from acestep.studio_api import analysis, service


class Case(unittest.TestCase):
    def setUp(self):
        from acestep.studio_api.routes import router

        self.dit = mock.Mock()
        self.engine = mock.Mock(spec=service.EngineService)
        app = FastAPI()
        app.state.dit_handler, app.state.llm_handler, app.state.studio_service = self.dit, "llm", self.engine
        app.include_router(router)
        self.client = TestClient(app)

    def outcome(self, response):
        self.assertEqual(response.status_code, 200, response.text)
        for _ in range(200):
            r = self.client.get(f"/v1/studio/tasks/{response.json()['task_id']}").json()
            if r["status"] != "running":
                return r
            time.sleep(0.01)
        self.fail("the task never finished")


class ServiceRouteTests(Case):
    def test_the_settings_in_use(self):
        self.engine.current.return_value = {"quantization": True}
        self.assertEqual(self.client.get("/v1/studio/service").json(), {"quantization": True})

    def test_a_reload_is_a_task(self):
        result = {"status": "✅", "settings": {}}
        self.engine.reload.return_value = result
        r = self.outcome(self.client.post("/v1/studio/service", json={"quantization": False}))
        self.assertEqual(r, {"status": "succeeded", "result": result})
        self.engine.reload.assert_called_once_with({"quantization": False})

    def test_a_failed_reload_gives_the_engine_words(self):
        self.engine.reload.side_effect = service.ServiceError("ERROR: offline")
        r = self.outcome(self.client.post("/v1/studio/service", json={"config_path": "x"}))
        self.assertEqual(r, {"status": "failed", "error": "ERROR: offline"})

    def test_a_bad_change_is_a_422_and_an_unknown_task_a_404(self):
        self.engine.check.side_effect = service.RequestError("unknown: x")
        r = self.client.post("/v1/studio/service", json={"x": 1})
        self.assertEqual((r.status_code, r.json()["detail"]), (422, "unknown: x"))
        self.assertEqual(self.client.get("/v1/studio/tasks/nope").status_code, 404)


class LoraRouteTests(Case):
    def test_each_action_calls_the_handler_and_gives_its_words(self):
        for route, body, method, args in (
            ("load", {"path": "./lora_output/techno"}, "load_lora", ("./lora_output/techno",)),
            ("unload", {}, "unload_lora", ()),
            ("scale", {"scale": 0.6}, "set_lora_scale", (0.6,)),
            ("enabled", {"enabled": False}, "set_use_lora", (False,)),
        ):
            getattr(self.dit, method).return_value = f"❌ {method}"
            r = self.client.post(f"/v1/studio/lora/{route}", json=body)
            self.assertEqual((r.status_code, r.json()), (200, {"message": f"❌ {method}"}))
            getattr(self.dit, method).assert_called_once_with(*args)

    def test_a_wrong_body_is_refused(self):
        for route, body in (("load", {}), ("scale", {"scale": "loud"}), ("enabled", {})):
            self.assertEqual(self.client.post(f"/v1/studio/lora/{route}", json=body).status_code, 422)


class AnalysisRouteTests(Case):
    def test_an_analysis_is_a_task(self):
        with tempfile.NamedTemporaryFile(suffix=".mp3") as f, \
                mock.patch.object(analysis, "run_analysis", return_value={"bpm": 96}) as run:
            r = self.outcome(self.client.post("/v1/studio/analyze", json={"path": f.name}))
            run.assert_called_once_with(self.dit, "llm", f.name)
        self.assertEqual(r, {"status": "succeeded", "result": {"bpm": 96}})
        self.assertEqual(self.client.post("/v1/studio/analyze", json={"path": "/no/file"}).status_code, 422)


class MountTests(unittest.TestCase):
    def test_the_engine_holds_its_launch_settings_from_the_start(self):
        from types import SimpleNamespace

        from acestep.studio_api.service_test import FakeDit, FakeLm, launch_params
        from acestep.ui.gradio.api.api_routes import setup_api_routes

        app = FastAPI()
        setup_api_routes(SimpleNamespace(app=app), FakeDit(), FakeLm(),
                         init_params=launch_params(config_path="acestep-v15-turbo"))
        with TestClient(app) as client:
            self.assertEqual(client.get("/v1/studio/service").json()["config_path"], "acestep-v15-turbo")


if __name__ == "__main__":
    unittest.main()
