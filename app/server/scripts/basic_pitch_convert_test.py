"""basic_pitch_convert.py: one JSON line on stdout, and no warnings about missing backends.

Runs without basic-pitch: a stand-in package logs the same import-time warnings as the real one
(CoreML, TFLite and TensorFlow missing), which the server would relay to its log on every conversion.

Run: python3 -m pytest -q app/server/scripts/basic_pitch_convert_test.py
"""
import json
import subprocess
import sys
import textwrap
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "basic_pitch_convert.py"


def fake_basic_pitch(root: Path) -> None:
    pkg = root / "basic_pitch"
    pkg.mkdir()
    (pkg / "__init__.py").write_text(textwrap.dedent("""
        import logging
        logging.warning("Coremltools is not installed.")
        logging.warning("tflite-runtime is not installed.")
        logging.warning("Tensorflow is not installed.")
        import warnings
        warnings.warn("pkg_resources is deprecated as an API.", UserWarning)
        ICASSP_2022_MODEL_PATH = "nmp.onnx"
    """))
    (pkg / "inference.py").write_text(textwrap.dedent("""
        def predict(path, **kwargs):
            return None, None, []
    """))


def run(tmp_path):
    fake_basic_pitch(tmp_path)
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(tmp_path / "in.wav"), str(tmp_path / "out.mid")],
        capture_output=True, text=True, env={"PYTHONPATH": str(tmp_path), "PATH": ""},
    )


def test_no_warnings_about_missing_backends(tmp_path):
    proc = run(tmp_path)
    assert "is not installed" not in proc.stderr
    assert "pkg_resources" not in proc.stderr


def test_still_one_json_line_and_its_own_progress(tmp_path):
    proc = run(tmp_path)
    result = json.loads(proc.stdout.strip().splitlines()[-1])
    assert result["success"] is True and result["noteCount"] == 0
    assert "[basic-pitch] Conversion" in proc.stderr


def test_without_basic_pitch_the_answer_is_no_basic_pitch(tmp_path):
    # The engine's Python before a reinstall: the server then tries the old environment.
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), str(tmp_path / "in.wav"), str(tmp_path / "out.mid")],
        capture_output=True, text=True, env={"PYTHONPATH": str(tmp_path), "PATH": ""},
    )
    result = json.loads(proc.stdout.strip().splitlines()[-1])
    assert result["success"] is False and result["code"] == "no-basic-pitch"
