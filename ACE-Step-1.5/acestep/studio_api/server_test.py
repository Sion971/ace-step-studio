"""The engine served without its page: the Studio's routes on a plain FastAPI application."""
import io
import json
import socket
import unittest
import urllib.request
from contextlib import redirect_stdout
from unittest.mock import patch

from acestep.studio_api import server
from acestep.studio_api.service_test import FakeDit, FakeLm, launch_params


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ServerTests(unittest.TestCase):
    """What the Studio finds on the port, and when it is told so."""

    def _app(self):
        return server.create_app(FakeDit(), FakeLm(), init_params=launch_params())

    def test_same_routes_as_beside_the_page(self):
        paths = set(self._app().openapi()["paths"])
        for path in ("/health", "/v1/models", "/v1/cancel", "/format_input", "/v1/studio/generate", "/v1/studio/service",
                     "/v1/studio/tasks/{task_id}", "/v1/studio/dataset", "/v1/studio/lora/load", "/v1/studio/analyze"):
            self.assertIn(path, paths)
        self.assertNotIn("/gradio_api/info", paths)

    def test_the_launch_settings_are_kept(self):
        app = self._app()
        self.assertEqual(app.state.studio_service.current()["config_path"], launch_params()["config_path"])
        self.assertEqual(app.state._active_dit_model, launch_params()["config_path"])

    def test_health_names_the_language_model_that_runs(self):
        from fastapi.testclient import TestClient

        llm = FakeLm()
        client = TestClient(server.create_app(FakeDit(), llm, init_params=launch_params()))
        for llm.current_model_name, llm.llm_initialized in (("acestep-5Hz-lm-1.7B", True), (None, False)):
            told = client.get("/health").json()["data"]
            self.assertEqual((told["lm_model"], told["lm_initialized"]), (llm.current_model_name, llm.llm_initialized))

    def test_the_ready_line_comes_once_the_port_answers(self):
        port, out = _free_port(), io.StringIO()
        with redirect_stdout(out):
            running = server.start(self._app(), "127.0.0.1", port)
        try:
            self.assertIn(f"Running on local URL:  http://127.0.0.1:{port}", out.getvalue())
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=5) as answer:
                self.assertEqual(json.load(answer)["data"]["status"], "ok")
        finally:
            server.stop(running)

    def test_a_taken_port_is_an_error_not_a_ready_engine(self):
        out = io.StringIO()
        with socket.socket() as taken:
            taken.bind(("127.0.0.1", 0))
            taken.listen()
            with redirect_stdout(out), self.assertRaises(OSError):
                server.start(self._app(), "127.0.0.1", taken.getsockname()[1])
        self.assertNotIn("Running on", out.getvalue())


class NoPageStartTests(unittest.TestCase):
    """``--no-page``: the pipeline starts the routes and never builds the page."""

    def test_the_page_is_neither_built_nor_launched(self):
        from acestep.acestep_v15_pipeline_test import PipelineStartupBackendTests

        with patch("acestep.studio_api.server.serve") as serve:
            _, captured = PipelineStartupBackendTests()._run_main(
                ["acestep", "--no-page", "--init_llm", "true", "--config_path", "acestep-v15-turbo", "--port", "8009"])
        self.assertEqual(captured, {})  # create_demo not called
        args, kwargs = serve.call_args
        self.assertEqual(args[2:], ("127.0.0.1", 8009))
        self.assertEqual(kwargs["init_params"]["config_path"], "acestep-v15-turbo")


if __name__ == "__main__":
    unittest.main()
