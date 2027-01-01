"""/format_input and /v1/create_sample_from_query, behind the Studio's "Enhance" and "Generate from scratch" buttons."""

import unittest
from types import SimpleNamespace
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from acestep.ui.gradio.api.api_routes import router


class FormatInputTests(unittest.TestCase):
    def ask(self, body):
        app = FastAPI()
        app.state.llm_handler = SimpleNamespace(llm_initialized=True)
        app.include_router(router)
        made = SimpleNamespace(success=True, caption="c", lyrics="l", bpm=84, keyscale="", timesignature="3", duration=None, language="")
        with mock.patch("acestep.inference.format_sample", return_value=made) as run:
            answer = TestClient(app).post("/format_input", json=body)
        self.assertEqual(answer.status_code, 200)
        return run.call_args.kwargs.get("user_metadata")

    def test_the_settings_chosen_hold_the_language_model(self):
        self.assertEqual(
            self.ask({"prompt": "soul", "param_obj": {
                "bpm": 84, "duration": 120.4, "key": "A minor", "time_signature": "3/4", "language": "fr"}}),
            {"bpm": 84, "duration": 120, "keyscale": "A minor", "timesignature": "3", "language": "fr"})
        self.assertEqual(self.ask({"prompt": "soul", "param_obj": '{"bpm": "90"}'}), {"bpm": 90})

    def test_top_k_and_top_p_reach_the_language_model(self):
        app = FastAPI()
        handler = SimpleNamespace(llm_initialized=True, create_sample_from_query=mock.Mock(return_value=({"caption": "c"}, "ok")))
        app.state.llm_handler = handler
        app.include_router(router)
        client = TestClient(app)
        for sent, want in (({"top_k": 40, "top_p": 0.9}, (40, 0.9)), ({}, (None, None)), ({"top_k": 0, "top_p": "x"}, (None, None))):
            with mock.patch("acestep.inference.format_sample", side_effect=RuntimeError("seen")) as run:
                client.post("/format_input", json={"prompt": "soul", **sent})
            client.post("/v1/create_sample_from_query", json={"query": "soul", **sent})
            for call in (run.call_args, handler.create_sample_from_query.call_args):
                self.assertEqual((call.kwargs["top_k"], call.kwargs["top_p"]), want)

    def test_what_is_on_auto_or_unreadable_is_left_to_it(self):
        for given in (None, {}, "not json", [1], {"bpm": 0, "duration": -1, "key": "", "time_signature": "", "language": "unknown"},
                      {"bpm": "fast", "duration": "long", "time_signature": "N/A"}):
            self.assertIsNone(self.ask({"prompt": "soul", "param_obj": given}), given)


class CreateSampleTests(unittest.TestCase):
    def test_the_settings_chosen_hold_the_language_model(self):
        """Lyrics written from nothing did not know the length of the song."""
        from acestep.llm_inference import LLMHandler

        handler = LLMHandler()
        handler.llm_initialized = True
        seen = []

        def generate(cfg, **_kw):
            seen.append(cfg["user_metadata"])
            return "<think>\nbpm: 84\n</think>\n[Verse]\nla", "ok"

        handler.build_formatted_prompt_for_inspiration = lambda **_kw: "prompt"
        handler.generate_from_formatted_prompt = generate
        app = FastAPI()
        app.state.llm_handler = handler
        app.include_router(router)
        client = TestClient(app)
        client.post("/v1/create_sample_from_query", json={"query": "soul", "vocal_language": "fr", "param_obj": {
            "bpm": 84, "duration": 120, "key": "A minor", "time_signature": "3"}})
        client.post("/v1/create_sample_from_query", json={"query": "soul", "vocal_language": "fr"})
        client.post("/v1/create_sample_from_query", json={"query": "soul"})
        self.assertEqual(seen, [
            {"bpm": 84, "duration": 120, "keyscale": "A minor", "timesignature": "3", "language": "fr"}, {"language": "fr"}, None])


if __name__ == "__main__":
    unittest.main()
