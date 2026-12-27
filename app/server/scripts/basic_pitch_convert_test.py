"""basic_pitch_convert.py: one JSON line on stdout, and no warnings about missing backends.

Runs without basic-pitch: a stand-in package logs the same import-time warnings as the real one
(CoreML, TFLite and TensorFlow missing), which the server would relay to its log on every conversion.

Run: python3 -m pytest -q app/server/scripts/basic_pitch_convert_test.py
"""
import json
import math
import struct
import subprocess
import sys
import textwrap
import wave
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


# --- A voice: what the separation leaves of the instruments is far fainter than the singing (about 37 dB) ---

RATE = 8000


def stem(path: Path, parts) -> None:
    """A stereo 16-bit WAV, as Demucs writes it: (seconds, amplitude) one after the other."""
    with wave.open(str(path), "wb") as out:
        out.setnchannels(2); out.setsampwidth(2); out.setframerate(RATE)
        for seconds, amplitude in parts:
            for i in range(int(seconds * RATE)):
                value = int(32767 * amplitude * math.sin(2 * math.pi * 440 * i / RATE))
                out.writeframes(struct.pack("<hh", value, value))


def convert(tmp_path, *options):
    fake_basic_pitch(tmp_path)
    (tmp_path / "basic_pitch" / "inference.py").write_text(textwrap.dedent("""
        class Note:
            def __init__(self, start, end): self.start, self.end = start, end
        class Instrument: pass
        class Midi:
            def write(self, path):
                open(path, "w").write(" ".join(str(n.start) for i in self.instruments for n in i.notes))
        def predict(path, **kwargs):
            midi, part = Midi(), Instrument()
            # a leftover, three sung notes, a soft one, a note past the end of the file
            part.notes = [Note(0.2, 0.6), Note(1.1, 1.5), Note(1.5, 1.9), Note(2.1, 2.5), Note(3.1, 3.6), Note(9, 9.5)]
            midi.instruments = [part]
            return None, midi, list(part.notes)
    """))
    stem(tmp_path / "in.wav", [(1, 0.004), (2, 0.3), (1, 0.03)])
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), str(tmp_path / "in.wav"), str(tmp_path / "out.mid"), *options],
        capture_output=True, text=True, env={"PYTHONPATH": str(tmp_path), "PATH": ""},
    )
    return json.loads(proc.stdout.strip().splitlines()[-1]), (tmp_path / "out.mid").read_text(), proc.stderr


def test_a_voice_loses_the_notes_far_fainter_than_the_singing(tmp_path):
    result, written, log = convert(tmp_path, "--voice")
    assert result["success"] is True and result["noteCount"] == 4
    assert written == "1.1 1.5 2.1 3.1"  # the soft note, 20 dB under, is still sung
    assert "2 notes" in log


def test_an_instrument_keeps_them_all(tmp_path):
    result, written, _ = convert(tmp_path)
    assert result["noteCount"] == 6 and written.startswith("0.2 ")


def test_a_voice_that_cannot_be_read_keeps_its_notes(tmp_path):
    fake_basic_pitch(tmp_path)
    (tmp_path / "in.wav").write_bytes(b"not a wav")
    sys.path.insert(0, str(SCRIPT.parent))
    try:
        from basic_pitch_convert import note_levels
    finally:
        sys.path.pop(0)
    assert note_levels(str(tmp_path / "in.wav"), [(0, 1)]) is None
