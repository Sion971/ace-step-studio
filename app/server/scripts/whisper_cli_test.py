"""whisper_cli.py: the usual whisper command, that reads the audio without ffmpeg when Windows refuses it.

Runs without Whisper or sphn: small stand-ins replace them.
Run: python3 -m pytest -q app/server/scripts/whisper_cli_test.py
"""
import hashlib
import http.server
import importlib.util
import subprocess
import sys
import threading
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent / "whisper_cli.py"


def run(tmp_path, ffmpeg, init="", cli="pass"):
    whisper = tmp_path / "whisper"
    whisper.mkdir()
    (whisper / "__init__.py").write_text(init)
    (whisper / "audio.py").write_text(f"def load_audio(file, sr=16000):\n    {ffmpeg}\n")
    # As the real one: the function is looked up in whisper.audio, and a failure ends without an error code.
    (whisper / "transcribe.py").write_text(
        "import sys\nfrom . import audio\n"
        f"def cli():\n    {cli}\n    try:\n        print('heard', audio.load_audio(sys.argv[1]), sys.argv[1:])\n"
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


# --- the model file -----------------------------------------------------------------------------------------------

BODY = bytes(range(256)) * 4000


@pytest.fixture
def site():
    """A site that gives the model, from any point; it notes from where it was asked."""
    asked = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            start = int((self.headers.get("Range") or "bytes=0-")[6:-1])
            asked.append(start)
            self.send_response(206 if start else 200)
            self.send_header("Content-Length", str(len(BODY) - start))
            self.end_headers()
            self.wfile.write(BODY[start:])

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}/{hashlib.sha256(BODY).hexdigest()}/small.pt", asked
    server.shutdown()


def fetch(url, root):
    spec = importlib.util.spec_from_file_location("whisper_cli", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.fetch_model(url, str(root), False)


def test_the_model_is_fetched_once(tmp_path, site, capsys):
    url, asked = site
    file = Path(fetch(url, tmp_path))
    assert file == tmp_path / "small.pt" and file.read_bytes() == BODY
    assert "not here yet" in capsys.readouterr().err
    fetch(url, tmp_path)
    assert asked == [0]
    assert capsys.readouterr().err == ""
    assert [f.name for f in tmp_path.iterdir()] == ["small.pt"]


def test_a_download_cut_midway_goes_on_from_there(tmp_path, site):
    url, asked = site
    (tmp_path / "small.pt.part").write_bytes(BODY[:300_000])
    assert Path(fetch(url, tmp_path)).read_bytes() == BODY
    assert asked == [300_000]


def test_a_damaged_file_is_named_and_replaced(tmp_path, site, capsys):
    url, _ = site
    (tmp_path / "small.pt").write_bytes(BODY[:1000])
    assert Path(fetch(url, tmp_path)).read_bytes() == BODY
    assert "damaged" in capsys.readouterr().err


def test_what_was_fetched_wrong_is_not_kept(tmp_path, site):
    url, _ = site
    (tmp_path / "small.pt.part").write_bytes(b"x" * 1000)
    with pytest.raises(RuntimeError):
        fetch(url, tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_whisper_uses_it(tmp_path):
    done = run(tmp_path, "return 'by ffmpeg'", init="def _download(url, root, in_memory): pass\n",
               cli="import whisper; print(whisper._download.__name__)")
    assert done.stdout.strip().splitlines()[0] == "fetch_model", done.stdout + done.stderr


# --- the language of a song ------------------------------------------------------------------------------------------

@pytest.fixture
def tool():
    spec = importlib.util.spec_from_file_location("whisper_cli", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def heard(windows):
    """A model that recognises, in each window of 30 s, what the list says."""
    asked = []

    def recognise(samples):
        index = int(samples[0])
        asked.append(index)
        return windows[index]
    return recognise, asked


def song(seconds):
    import numpy as np
    return (np.arange(seconds * 16000) // (30 * 16000)).astype("float32")


def test_the_language_is_that_of_the_song_not_of_its_intro(tool):
    """A French song of 4:34 was written down in Russian: Whisper goes by the first 30 s, here without a voice."""
    recognise, asked = heard([{"ru": .5, "fr": .1}] + [{"fr": .8, "ru": .05}] * 7 + [{"en": .3, "fr": .2}] * 2)
    language, share = tool.song_language(song(290), recognise)
    assert language == "fr" and 0.5 < share < 0.8
    assert len(asked) == tool.LANGUAGE_WINDOWS and asked[0] == 0 and asked[-1] >= 8


def test_a_short_audio_is_heard_once(tool):
    recognise, asked = heard([{"ko": .9}])
    assert tool.song_language(song(20), recognise) == ("ko", .9)
    assert asked == [0]


def transcribed(tool, language=None, multilingual=True, fails=False):
    import types
    calls = []
    module = types.SimpleNamespace(transcribe=lambda model, audio, **options: calls.append((audio, options)) or {"language": options.get("language")})

    def recognise(samples):
        if fails:
            raise RuntimeError("no memory")
        return {"fr": .9}
    tool.listen_for_the_language(module, load_audio=lambda file: song(90), recogniser=lambda model: recognise)
    module.transcribe(types.SimpleNamespace(is_multilingual=multilingual), "a.mp3", language=language, beam_size=5)
    return calls[0]


def test_whisper_is_given_the_language_found(tool):
    audio, options = transcribed(tool)
    assert options == {"language": "fr", "beam_size": 5}
    assert len(audio) == 90 * 16000  # already read: not a second time


def test_a_language_asked_for_is_kept_and_a_failure_leaves_the_choice_to_whisper(tool):
    assert transcribed(tool, language="ru") == ("a.mp3", {"language": "ru", "beam_size": 5})
    assert transcribed(tool, multilingual=False)[1]["language"] is None
    assert transcribed(tool, fails=True)[1]["language"] is None
