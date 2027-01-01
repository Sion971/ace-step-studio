"""The engine starts and does all the Studio asks without Gradio: each script runs in a process where importing it is an error."""
import subprocess
import sys
import unittest
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[2]

RELOAD = """
from acestep.studio_api.service import EngineService
class Dit:
    model = object()
    get_available_acestep_v15_models = lambda s: ["acestep-v15-xl-turbo"]
    is_flash_attention_available = lambda s, device=None: True
    initialize_service = lambda s, *a, **k: ("DiT ok", True)
class Lm:
    llm_initialized = True
    get_available_5hz_lm_models = lambda s: ["acestep-5Hz-lm-0.6B"]
    initialize = lambda s, **k: ("LM ok", True)
out = EngineService(Dit(), Lm()).reload({"quantization": False, "init_llm": True})
print("DONE", "DiT ok\\nLM ok" in out["status"])
"""

ANALYSIS = """
import tempfile
from types import SimpleNamespace as N
from acestep.studio_api import analysis
heard = N(success=True, status_message="ok", caption="pop", lyrics="la", bpm=96, duration=60, keyscale="", language="fr", timesignature="4")
analysis.understand_music = lambda **k: heard
with tempfile.NamedTemporaryFile(suffix=".mp3") as f:
    out = analysis.run_analysis(N(model=1, convert_src_audio_to_codes=lambda p: "<|audio_code_1|>"), N(llm_initialized=True), f.name)
print("DONE", out["understood"] and out["bpm"] == 96)
"""

DATASET = """
import json, os, tempfile
from types import SimpleNamespace as N
from acestep.studio_api.dataset import StudioDataset, tensors_info
from acestep.training import path_safety
from acestep.training.dataset_builder import DatasetBuilder
DatasetBuilder.label_all_samples = lambda s, **k: (s.samples, "labelled")
DatasetBuilder.preprocess_to_tensors = lambda s, **k: ([], "preprocessed")
with tempfile.TemporaryDirectory() as d:
    d = os.path.realpath(d)
    path_safety.set_safe_root(d)
    song = {"id": "a", "audio_path": d + "/a.mp3", "filename": "a.mp3", "caption": "pop", "labeled": True, "duration": 9.0}
    path = d + "/set.json"
    json.dump({"metadata": {"name": "mine"}, "samples": [song]}, open(path, "w"))
    dit, lm, data = N(model=1), N(llm_initialized=True), StudioDataset()
    said = [data.load(path)["status"], data.edit(0, "rock", "", "Caption", "la", 90, "", "4", "fr", False)["status"]]
    data.settings("tag", "prepend", False, 0)
    said += [data.save(path, "mine"), data.label(dit, lm, False, False, False, False)["status"],
             data.preprocess(dit, path, d + "/out", "LoRA")["status"], tensors_info(d)]
print("DONE", ["Loaded dataset" in said[0], "Updated" in said[1], "saved" in said[2], said[3], said[4], "No .pt" in said[5]])
"""

START = """
from unittest import mock
from fastapi.testclient import TestClient
from acestep.acestep_v15_pipeline_test import PipelineStartupBackendTests
from acestep.studio_api import server
from acestep.studio_api.service_test import FakeDit, FakeLm
def serve(dit, llm, host, port, **kw):
    print("DONE", TestClient(server.create_app(FakeDit(), FakeLm())).get("/health").json()["data"]["status"])
with mock.patch.object(server, "serve", serve):
    PipelineStartupBackendTests()._run_main(["acestep", "--no-page", "--init_llm", "true", "--config_path", "acestep-v15-turbo"])
"""

API_SERVER = """
import acestep.api_server
print("DONE True")
"""


class NoGradioTests(unittest.TestCase):
    def run_script(self, script):
        done = subprocess.run([sys.executable, "-c", 'import sys\nsys.modules["gradio"] = None\n' + script], cwd=ENGINE,
                              capture_output=True, text=True, timeout=300)
        return next((line for line in done.stdout.splitlines() if line.startswith("DONE")), done.stderr[-2000:])

    def test_the_start_without_the_page(self):
        self.assertEqual(self.run_script(START), "DONE ok")

    def test_the_engine_s_own_api_server(self):
        self.assertEqual(self.run_script(API_SERVER), "DONE True")

    def test_a_model_reload(self):
        self.assertEqual(self.run_script(RELOAD), "DONE True")

    def test_an_audio_analysis(self):
        self.assertEqual(self.run_script(ANALYSIS), "DONE True")

    def test_the_whole_life_of_a_dataset(self):
        self.assertEqual(self.run_script(DATASET), "DONE [True, True, True, 'labelled', 'preprocessed', True]")


if __name__ == "__main__":
    unittest.main()
