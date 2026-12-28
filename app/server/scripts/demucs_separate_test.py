"""demucs_separate.py: device choice, fallback to the processor, and the no-demucs answer.

Runs without torch or Demucs: small stand-ins replace them.
Run: python3 -m pytest -q app/server/scripts/demucs_separate_test.py
"""
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

SCRIPT = Path(__file__).resolve().parent / "demucs_separate.py"
spec = importlib.util.spec_from_file_location("demucs_separate", SCRIPT)
ds = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ds)

GIB = 1024 ** 3


class FakeOOM(Exception):
    pass


class FakeCuda:
    def __init__(self, available=True, free_gib=4.0):
        self.available = available
        self.free = int(free_gib * GIB)
        self.emptied = 0

    def is_available(self):
        return self.available

    def mem_get_info(self):
        return self.free, 8 * GIB

    def empty_cache(self):
        self.emptied += 1


class FakeTorch:
    OutOfMemoryError = FakeOOM

    def __init__(self, available=True, free_gib=4.0, cuda_version="13.0"):
        self.cuda = FakeCuda(available, free_gib)
        self.version = type("V", (), {"cuda": cuda_version})()


def test_env_cpu_forces_the_processor():
    assert ds.pick_device(FakeTorch(), {"DEMUCS_DEVICE": "cpu"})[0] == "cpu"


def test_no_card_means_the_processor():
    assert ds.pick_device(FakeTorch(available=False), {})[0] == "cpu"


def test_rocm_or_other_non_nvidia_builds_stay_on_the_processor():
    assert ds.pick_device(FakeTorch(cuda_version=None), {})[0] == "cpu"


def test_too_little_free_memory_means_a_fresh_processor_run():
    # Reading the free memory opened a session on the card: this process must not separate on the processor while
    # holding it, the server reruns the separation in a fresh process with DEMUCS_DEVICE=cpu.
    device, reason = ds.pick_device(FakeTorch(free_gib=1.0), {})
    assert device == "retry-cpu" and "1.0" in reason


def test_a_card_that_cannot_be_read_means_a_fresh_processor_run():
    torch = FakeTorch()
    def broken():
        raise RuntimeError("CUDA error: initialization error")
    torch.cuda.mem_get_info = broken
    device, reason = ds.pick_device(torch, {})
    assert device == "retry-cpu" and "initialization" in reason


def test_enough_free_memory_means_the_card():
    assert ds.pick_device(FakeTorch(free_gib=2.0), {"DEMUCS_DEVICE": "auto"})[0] == "cuda"


class FakeSeparator:
    fail_with = None
    not_here = ()  # models that cannot be downloaded

    def __init__(self, model, device, progress=False):
        if model in FakeSeparator.not_here:
            raise OSError("no network")
        self.model = model
        self.device = device
        self.samplerate = 44100

    def separate_audio_file(self, path):
        if FakeSeparator.fail_with is not None:
            raise FakeSeparator.fail_with
        return None, {"vocals": "v"}


def test_the_card_separates_and_gives_its_rate():
    FakeSeparator.fail_with = None
    assert ds.separate_on(FakeSeparator, ["htdemucs"], "in.wav", "cuda")[:4] == ("ok", {"vocals": "v"}, 44100, "htdemucs")


def test_any_failure_on_the_card_asks_for_a_processor_run():
    for error in (FakeOOM("CUDA out of memory"), RuntimeError("CUBLAS_STATUS_ALLOC_FAILED"), RuntimeError("CUDA error")):
        FakeSeparator.fail_with = error
        outcome, reason, *_ = ds.separate_on(FakeSeparator, ["htdemucs"], "in.wav", "cuda")
        assert outcome == "retry-cpu" and str(error) in reason
    FakeSeparator.fail_with = None


def test_a_failure_on_the_processor_is_a_real_failure():
    FakeSeparator.fail_with = RuntimeError("bad audio file")
    try:
        ds.separate_on(FakeSeparator, ["htdemucs"], "in.wav", "cpu")
        assert False, "should raise"
    except RuntimeError as e:
        assert "bad audio" in str(e)
    FakeSeparator.fail_with = None


def test_the_voice_alone_uses_the_model_tuned_for_it_and_no_other_stem():
    # That model hears the other instruments badly: only its voice is kept.
    assert ds.models_for("voice") == (["04573f0d", "htdemucs"], ["vocals"])
    assert ds.models_for("2") == (["04573f0d", "htdemucs"], ["vocals"])
    assert ds.models_for("4") == (["htdemucs"], None)
    assert ds.models_for("6") == (["htdemucs_6s"], None)


def test_without_network_the_voice_comes_from_the_usual_model():
    FakeSeparator.not_here = ("04573f0d",)
    try:
        for device in ("cuda", "cpu"):
            assert ds.separate_on(FakeSeparator, ["04573f0d", "htdemucs"], "in.wav", device)[3] == "htdemucs"
    finally:
        FakeSeparator.not_here = ()
    assert ds.separate_on(FakeSeparator, ["04573f0d", "htdemucs"], "in.wav", "cpu")[3] == "04573f0d"


def test_without_torch_or_demucs_the_answer_is_no_demucs(tmp_path):
    blocker = tmp_path / "torch"
    blocker.mkdir()
    (blocker / "__init__.py").write_text("raise ImportError('no torch here')\n")
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), "in.wav", str(tmp_path / "out"), "4"],
        capture_output=True, text=True, env={"PYTHONPATH": str(tmp_path), "PATH": ""},
    )
    result = json.loads(proc.stdout.strip().splitlines()[-1])
    assert result["success"] is False and result["code"] == "no-demucs"


def test_the_voice_run_writes_the_voice_only(tmp_path):
    (tmp_path / "torch.py").write_text("class cuda:\n    is_available = staticmethod(lambda: False)\n")
    (tmp_path / "demucs").mkdir()
    (tmp_path / "demucs" / "__init__.py").write_text("")
    (tmp_path / "demucs" / "api.py").write_text(
        "class T:\n    def cpu(self): return self\n"
        "class Separator:\n    samplerate = 44100\n"
        "    def __init__(self, model, device, progress): pass\n"
        "    def separate_audio_file(self, path): return None, {'drums': T(), 'vocals': T()}\n"
        "def save_audio(stem, path, samplerate): open(path, 'w').write('x')\n")
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), "in.wav", str(tmp_path / "out"), "voice"],
        capture_output=True, text=True, env={"PYTHONPATH": str(tmp_path), "PATH": ""},
    )
    result = json.loads(proc.stdout.strip().splitlines()[-1])
    assert result["success"] is True and result["model"] == "04573f0d"
    assert list(result["stems"]) == ["vocals"]
    assert [f.name for f in (tmp_path / "out").iterdir()] == ["vocals.wav"]


# --- The voice and the instrumental: the song minus the voice, only while she sings ---

RATE = 1000


def voice(*parts):
    """A stereo voice: (seconds, amplitude) one after the other."""
    return np.concatenate([np.full((2, int(seconds * RATE)), amplitude) for seconds, amplitude in parts], axis=1)


def test_phrases_are_cut_by_silences_and_faint_leftovers():
    phrases = ds.phrases_of(voice((1, 0.003), (2, 0.5), (0.2, 0), (1, 0.3), (1, 0.003), (1, 0.4)), RATE)
    assert [(round(a, 1), round(b, 1)) for a, b in phrases] == [(1.0, 4.2), (5.2, 6.2)]
    assert ds.phrases_of(np.zeros((2, 3000)), RATE) == []
    assert ds.phrases_of(np.zeros((2, 0)), RATE) == []


def test_a_phrase_without_a_word_is_not_sung():
    phrases = [(11.0, 13.0), (16.0, 18.0), (20.0, 21.0)]
    # 10.2: Whisper puts the first word of a phrase up to a second early. 18.9 belongs to the last one.
    assert ds.sung_phrases(phrases, [10.2, 12, 18.9]) == ([(11.0, 13.0), (20.0, 21.0)], [(16.0, 18.0)])
    assert ds.sung_phrases(phrases, []) == (phrases, [])  # words unknown: all of it is singing
    assert ds.sung_phrases(phrases, [500.0]) == (phrases, [])  # and none that fits: not trusted either


def test_the_instrumental_is_the_song_itself_outside_the_sung_phrases():
    stem = voice((1, 0), (2, 0.5), (2, 0), (1, 0.4), (1, 0))  # sung at 1 s, an instrument taken for a voice at 5 s
    song = stem + 0.1
    alone, instrumental, wordless = ds.split_voice(song, stem, RATE, [1.5])
    assert np.allclose(alone + instrumental, song)
    assert np.allclose(instrumental[:, 1200:2800], 0.1)   # while she sings: without her
    assert np.array_equal(instrumental[:, 4000:], song[:, 4000:])  # the instrument is back, untouched
    assert not alone[:, 4000:].any()
    assert [(round(a), round(b)) for a, b in wordless] == [(5, 6)]


def test_voice_and_instrumental_from_the_command_line(tmp_path):
    (tmp_path / "torch.py").write_text(
        "class cuda:\n    is_available = staticmethod(lambda: False)\ndef from_numpy(a): return a\n")
    (tmp_path / "demucs").mkdir()
    (tmp_path / "demucs" / "__init__.py").write_text("")
    (tmp_path / "demucs" / "api.py").write_text(
        "import numpy as np\n"
        "class T:\n    def __init__(self, a): self.a = a\n    def cpu(self): return self\n    def numpy(self): return self.a\n"
        "class Separator:\n    samplerate = 1000\n"
        "    def __init__(self, model, device, progress): pass\n"
        "    def separate_audio_file(self, path):\n"
        "        v = np.zeros((2, 6000), 'float32'); v[:, 1000:2000] = .5; v[:, 4000:5000] = .5\n"
        "        return T(v + .1), {'vocals': T(v), 'drums': T(v)}\n"
        "def save_audio(stem, path, samplerate): np.save(open(path, 'wb'), getattr(stem, 'a', stem))\n")
    (tmp_path / "words.json").write_text("[1.2]")
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), "in.wav", str(tmp_path / "out"), "2", str(tmp_path / "words.json")],
        capture_output=True, text=True, env={"PYTHONPATH": str(tmp_path), "PATH": ""},
    )
    result = json.loads(proc.stdout.strip().splitlines()[-1])
    assert result["success"] is True, proc.stderr
    assert sorted(result["stems"]) == ["instrumental", "vocals"]
    # The voice before its passages without words were taken out: kept for the score, not shown as a stem.
    whole, alone = np.load(result["voice"]), np.load(result["stems"]["vocals"])
    assert whole.shape == alone.shape and np.abs(whole).sum() > np.abs(alone).sum()
    assert [[round(a), round(b)] for a, b in result["wordless"]] == [[4, 5]]
    kept = np.load(result["stems"]["instrumental"])
    assert round(float(kept[0, 4500]), 2) == 0.6 and round(float(kept[0, 1500]), 2) == 0.1


def test_the_moments_of_the_words_come_from_a_file(tmp_path):
    # On the command line they were limited to 1500: the end of a long rap went to the instrumental.
    file = tmp_path / "words.json"
    file.write_text("[" + ",".join(str(n / 10) for n in range(5000)) + "]")
    assert len(ds.read_words(["demucs_separate.py", "in", "out", "2", str(file)])) == 5000
    assert ds.read_words(["demucs_separate.py", "in", "out", "2"]) == []
