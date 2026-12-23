"""Who the engine answers: the Studio, with its key. Not the pages a browser has open on this computer."""
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from acestep.studio_api import server
from acestep.studio_api.service_test import FakeDit, FakeLm, launch_params
from acestep.ui.gradio.api import api_routes

KEY = {"Authorization": "Bearer k3y"}


class DoorTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(api_routes.set_api_key, None)
        self.dit = FakeDit()

    def client(self, key="k3y"):
        return TestClient(server.create_app(self.dit, FakeLm(), api_key=key, init_params=launch_params()), raise_server_exceptions=False)

    def test_every_route_but_health_wants_the_key(self):
        client = self.client()
        paths = client.app.openapi()["paths"]
        self.assertGreater(len(paths), 20)
        for path, methods in paths.items():
            for method in methods:
                url = path.replace("{task_id}", "t").replace("{index}", "0")
                for headers in ({}, {"Authorization": "Bearer wrong"}):
                    got = client.request(method, url, headers=headers).status_code
                    if path == "/health":
                        self.assertEqual(got, 200)
                    else:
                        self.assertEqual(got, 401, f"{method} {path}")
        self.assertFalse(hasattr(self.dit.model, "_cancel_generation"))
        self.assertEqual(client.get("/docs").status_code, 401)
        self.assertEqual(client.get("/v1/studio/service", headers=KEY).status_code, 200)

    def test_no_page_of_a_browser_is_invited(self):
        client = self.client()
        for origin in ("null", "https://evil.example", "http://localhost:3001"):
            answer = client.options("/v1/studio/generate", headers={
                "Origin": origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization"})
            self.assertNotIn("access-control-allow-origin", answer.headers, origin)

    def test_without_a_key_another_site_is_still_refused(self):
        """An engine started by hand has no key: a plain POST, which no browser asks about first, must not go through."""
        client = self.client(key=None)
        with mock.patch("acestep.studio_api.generation.start_generation") as start:
            for origin in ("null", "https://evil.example", "http://localhost.evil.example"):
                for path in ("/v1/studio/generate", "/v1/cancel", "/release_task", "/v1/init", "/v1/studio/dataset/load"):
                    answer = client.post(path, content="{}", headers={"Origin": origin, "Content-Type": "text/plain"})
                    self.assertEqual(answer.status_code, 403, f"{path} from {origin}")
            start.assert_not_called()
        self.assertFalse(hasattr(self.dit.model, "_cancel_generation"))
        self.assertEqual(client.get("/v1/studio/service").status_code, 200)
        self.assertEqual(client.get("/v1/studio/service", headers={"Origin": "http://127.0.0.1:8001"}).status_code, 200)

    def test_the_page_s_rule_leaves_out_isolated_frames(self):
        self.assertNotIn("null", api_routes._CORS_KWARGS["allow_origins"])

    def test_a_generation_is_asked_in_json(self):
        client = self.client()
        with mock.patch("acestep.studio_api.generation.start_generation", return_value="t") as start:
            self.assertEqual(client.post("/v1/studio/generate", content="{}", headers={**KEY, "Content-Type": "text/plain"}).status_code, 422)
            self.assertEqual(client.post("/v1/studio/generate", json=[1], headers=KEY).status_code, 422)
            start.assert_not_called()
            self.assertEqual(client.post("/v1/studio/generate", json={}, headers=KEY).json(), {"task_id": "t"})


class KeyFromTheEnvironmentTests(unittest.TestCase):
    def test_the_studio_gives_it_by_the_environment(self):
        """Not on the command line, which any program of the computer can read."""
        from acestep.acestep_v15_pipeline_test import PipelineStartupBackendTests

        argv = ["acestep", "--no-page", "--config_path", "acestep-v15-turbo"]
        for env, expected in (({"ACESTEP_API_KEY": "k3y"}, "k3y"), ({"ACESTEP_API_KEY": ""}, None), ({}, None)):
            with mock.patch("acestep.studio_api.server.serve") as serve:
                PipelineStartupBackendTests()._run_main(argv, env=env)
            self.assertEqual(serve.call_args.kwargs["api_key"], expected)


class CancelTests(unittest.TestCase):
    def test_a_cancel_come_too_late_does_not_stop_the_next_song(self):
        from acestep.studio_api import generation

        dit = FakeDit()
        dit.model = mock.Mock(_cancel_generation=True)
        seen = []
        with mock.patch.object(generation, "normalize_request", return_value={}), \
                mock.patch.object(generation, "_generate", side_effect=lambda *a, **k: seen.append(dit.model._cancel_generation), create=True), \
                mock.patch("acestep.studio_api.song.generate", side_effect=lambda *a, **k: seen.append(dit.model._cancel_generation)):
            try:
                generation.run_generation(dit, FakeLm(), {})
            except Exception:  # noqa: BLE001 - only what the song saw matters
                pass
        self.assertEqual(seen, [False])


if __name__ == "__main__":
    unittest.main()
