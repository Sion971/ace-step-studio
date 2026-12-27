"""whisper_cli.py: the usual whisper command, that reads the audio without ffmpeg when Windows refuses it.

Runs without Whisper or sphn: small stand-ins replace them.
Run: python3 -m pytest -q app/server/scripts/whisper_cli_test.py
"""
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "whisper_cli.py"


def run(tmp_path, ffmpeg):
    whisper = tmp_path / "whisper"
    whisper.mkdir()
    (whisper / "__init__.py").write_text("")
    (whisper / "audio.py").write_text(f"def load_audio(file, sr=16000):\n    {ffmpeg}\n")
    # As the real one: the function is looked up in whisper.audio, and a failure ends without an error code.
    (whisper / "transcribe.py").write_text(
        "import sys\nfrom . import audio\n"
        "def cli():\n    try:\n        print('heard', audio.load_audio(sys.argv[1]), sys.argv[1:])\n"
        "    except Exception as e:\n        print('Skipping', e)\n")
    (tmp_path / "sphn.py").write_text(
        "import numpy as np\ndef read(file, sample_rate=None): return np.array([[0., 1.], [1., 1.]], 'float64'), sample_rate\n")
    return subprocess.run([sys.executable, str(SCRIPT), "a.flac", "--model", "small"], capture_output=True, text=True,
                          env={"PYTHONPATH": str(tmp_path), "PATH": ""})


def test_ffmpeg_reads_the_audio_when_it_can(tmp_path):
    done = run(tmp_path, "return 'by ffmpeg'")
    assert done.stdout.strip() == "heard by ffmpeg ['a.flac', '--model', 'small']"


def test_a_refused_or_missing_ffmpeg_is_replaced(tmp_path):
    done = run(tmp_path, "raise OSError('[WinError 4551] blocked')")
    assert done.stdout.startswith("heard [0.5 1. ]"), done.stdout + done.stderr  # mono
    assert "4551" in done.stderr


def test_a_file_ffmpeg_cannot_read_is_tried_too(tmp_path):
    assert run(tmp_path, "raise RuntimeError('Failed to load audio')").stdout.startswith("heard")
