"""/format_input, the route behind the Studio's "Enhance" buttons."""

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

    def test_what_is_on_auto_or_unreadable_is_left_to_it(self):
        for given in (None, {}, "not json", [1], {"bpm": 0, "duration": -1, "key": "", "time_signature": "", "language": "unknown"},
                      {"bpm": "fast", "duration": "long", "time_signature": "N/A"}):
            self.assertIsNone(self.ask({"prompt": "soul", "param_obj": given}), given)


if __name__ == "__main__":
    unittest.main()
