"""Checks on the audio tools environment (Demucs + basic-pitch, Python 3.12, no TensorFlow).

Run: python3 -m unittest audio_tools_install_test
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SETUP = ROOT / "app/server/setup-demucs-venv.sh"
REQS = ROOT / "app/server/audio-tools-requirements.txt"


def read(path):
    return path.read_text(encoding="utf-8")


def code(text, comment="#"):
    """Text without comment lines (comments may explain why TensorFlow is gone)."""
    return "\n".join(l for l in text.splitlines() if not l.lstrip().lower().startswith(comment))


def pins(text):
    out = {}
    for line in text.splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            name = re.split(r"[=<>]", line, maxsplit=1)[0].strip().lower().replace("_", "-")
            out[name] = line
    return out


class RequirementsTests(unittest.TestCase):
    def test_shared_list_pins_demucs_and_basic_pitch_dependencies(self):
        p = pins(read(REQS))
        self.assertEqual(p["demucs"], "demucs==4.1.0")
        self.assertEqual(p["numpy"], "numpy==2.4.6")
        self.assertEqual(p["onnxruntime"], "onnxruntime==1.32.0")
        self.assertEqual(p["resampy"], "resampy==0.4.2")
        self.assertEqual(p["setuptools"], "setuptools<81")
        for name in ("librosa", "pretty-midi", "mir-eval", "scipy"):
            self.assertIn("==", p[name])
        # basic-pitch itself goes in with --no-deps, and never TensorFlow.
        self.assertNotIn("basic-pitch", p)
        self.assertNotIn("tensorflow", code(read(REQS)).lower())


class LinuxTests(unittest.TestCase):
    def test_no_python_311_deadsnakes_or_tensorflow(self):
        for path in (ROOT / "install.sh", SETUP):
            text = code(read(path)).lower()
            for word in ("python3.11", "deadsnakes", "tensorflow", "3.11"):
                self.assertNotIn(word, text, f"{word} in {path.name}")

    def test_setup_script_builds_python_312_with_uv(self):
        text = read(SETUP)
        self.assertIn('uv venv --python 3.12 "$VENV_DIR"', text)
        self.assertIn("audio-tools-requirements.txt", text)
        self.assertRegex(text, r'uv pip install --python "\$PY" --no-deps "basic-pitch==0\.4\.0"')
        self.assertIn("from basic_pitch.inference import predict", text)
        self.assertIn("import demucs.api", text)

    def test_old_basic_pitch_setup_script_is_gone(self):
        self.assertFalse((ROOT / "app/server/setup-basic-pitch-venv.sh").exists())

    def test_install_sh_reuses_the_environment_only_if_both_tools_import(self):
        text = read(ROOT / "install.sh")
        start = text.index('DEMUCS_VENV="app/server/demucs-venv"')
        block = text[start:text.index("cuda_version.txt", start)]
        reuse = block[:block.index("else")]
        self.assertIn("import demucs.api", reuse)
        self.assertIn("from basic_pitch.inference import predict", reuse)

    def test_install_sh_deletes_the_old_environment_only_after_success(self):
        text = read(ROOT / "install.sh")
        setup_at = text.index("bash app/server/setup-demucs-venv.sh")
        rm_at = text.index('rm -rf "app/server/basic-pitch-venv"')
        self.assertLess(setup_at, rm_at)
        check = text[setup_at:rm_at]
        self.assertIn("from basic_pitch.inference import predict", check)

    def test_install_sh_has_13_steps(self):
        labels = re.findall(r"\[\d+b?/(\d+)\]", read(ROOT / "install.sh"))
        self.assertTrue(labels)
        self.assertEqual(set(labels), {"13"})


class WindowsTests(unittest.TestCase):
    def setUp(self):
        self.bat = read(ROOT / "install.bat")
        start = self.bat.index("[13/13]")
        self.step = self.bat[start:self.bat.index("\n:demucs_done\n", start)]

    def test_no_python_311_anywhere_and_one_audio_tools_step(self):
        text = code(self.bat, "rem")
        self.assertNotIn("--python 3.11", text)
        self.assertNotIn('"demucs==4.1.0"', code(self.step, "rem"))  # the audio tools step takes it from the shared list
        self.assertEqual(text.count("uv venv --python 3.12 .venv-demucs"), 1)

    def test_no_python_311_or_tensorflow_in_the_step(self):
        text = code(self.step, "rem").lower()
        for word in ("3.11", "tensorflow", ".venv-basicpitch\\scripts\\python.exe -c", "basic-pitch[onnx]"):
            self.assertNotIn(word, text)

    def test_builds_python_312_from_the_shared_list(self):
        self.assertIn("uv venv --python 3.12 .venv-demucs", self.step)
        self.assertIn("-r app\\server\\audio-tools-requirements.txt", self.step)
        self.assertIn('--no-deps "basic-pitch==0.4.0"', self.step)
        self.assertIn('"torch==2.14.1"', self.step)

    def test_reuses_the_environment_only_if_both_tools_import(self):
        reuse = self.step[:self.step.index("\n:dm_recreate\n")]
        self.assertIn("import demucs.api", reuse)
        self.assertIn("basic_pitch.inference", reuse)

    def test_deletes_the_old_environment_after_success(self):
        ok_at = self.step.index("\n:dm_ok\n")
        self.assertIn('rmdir /s /q ".venv-basicpitch"', self.step[ok_at:])
        self.assertNotIn(".venv-basicpitch", self.step[:ok_at])

    def test_has_13_steps(self):
        labels = re.findall(r"\[\d+b?/(\d+)\]", self.bat)
        self.assertTrue(labels)
        self.assertEqual(set(labels), {"13"})

    def test_run_bat_uses_the_old_environment_only_while_it_exists(self):
        text = read(ROOT / "run.bat")
        self.assertIn('if exist "%SCRIPT_DIR%.venv-basicpitch\\Scripts\\python.exe" set "BASIC_PITCH_PYTHON_PATH=%SCRIPT_DIR%.venv-basicpitch\\Scripts\\python.exe"', text)
        self.assertIn('set "BASIC_PITCH_PYTHON_PATH=%SCRIPT_DIR%.venv-demucs\\Scripts\\python.exe"', text)
        self.assertLess(text.index('.venv-demucs\\Scripts\\python.exe"\n'), text.index('if exist "%SCRIPT_DIR%.venv-basicpitch'))


class CheckImportsTests(unittest.TestCase):
    def groups(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("check_imports", ROOT / "check-imports.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return {k: [m for m, _ in v] for k, v in mod.MODULES.items()}

    def test_audiotools_group_loads_demucs_basic_pitch_and_their_native_modules(self):
        names = self.groups()["audiotools"]
        for m in ("demucs.api", "onnxruntime", "numba", "resampy", "soundfile", "soxr", "basic_pitch.inference"):
            self.assertIn(m, names)

    def test_demucs_group_stays_as_before_for_an_old_environment(self):
        # An old .venv-demucs (Python 3.11) has no basic-pitch: checking it for basic-pitch would never pass,
        # and run.bat would wait 20 minutes at every launch (sac_pending.txt).
        self.assertNotIn("basic_pitch.inference", self.groups()["demucs"])

    def test_launchers_check_the_new_group_only_once_the_old_environment_is_gone(self):
        for name, prefix in (("install.bat", ""), ("run.bat", "%SCRIPT_DIR%")):
            text = read(ROOT / name)
            old = f'if exist "{prefix}.venv-basicpitch\\Scripts\\python.exe" ('
            at = text.index(old, text.index(" main 2>nul"))
            block = text[at:at + 900]
            self.assertIn("check-imports.py\" demucs" if prefix else "check-imports.py demucs", block, name)
            self.assertIn("check-imports.py\" audiotools" if prefix else "check-imports.py audiotools", block, name)
            self.assertLess(block.index("demucs 2>nul"), block.index("audiotools 2>nul"), name)


class FfprobeTests(unittest.TestCase):
    """ffprobe only reads song lengths; refused by Smart App Control, the server reads them with Python.
    Waiting for it made install.bat retry for 6 minutes and run.bat for up to 20, for nothing."""

    def ffprobe_block(self, text):
        at = text.index('ffprobe.exe" (') if '"%SCRIPT_DIR%ffmpeg\\ffprobe.exe" (' in text else text.index('if exist "ffmpeg\\ffprobe.exe" (')
        return text[at:text.index("\n)\n", at)]

    def test_install_bat_reports_ffprobe_without_waiting(self):
        block = self.ffprobe_block(read(ROOT / "install.bat"))
        self.assertNotIn("SAC_BAD", block)
        self.assertIn("[ffprobe]", block)

    def test_run_bat_does_not_wait_for_ffprobe(self):
        text = read(ROOT / "run.bat")
        start = text.index("\n:sac_wait\n")
        loop = text[start:text.index("\n:sac_wait_giveup\n", start)]
        self.assertNotIn("ffprobe.exe", loop)


class EngineDemucsTests(unittest.TestCase):
    """Demucs in the engine's environment (PyTorch with CUDA): stem separation on the card."""
    PACKAGES = '"demucs==4.1.0" "julius==0.2.8" "lameenc==1.9.0" "sphn==0.2.1"'

    def test_install_sh_adds_demucs_to_the_engine_after_whisper(self):
        text = read(ROOT / "install.sh")
        line = f"uv pip install --no-deps {self.PACKAGES}"
        self.assertIn(line, text)
        self.assertLess(text.index("uv pip install openai-whisper"), text.index(line))
        self.assertLess(text.index(line), text.index("unset UV_CONSTRAINT"))

    def test_install_bat_adds_demucs_to_the_engine_after_whisper(self):
        text = read(ROOT / "install.bat")
        line = f"uv pip install --no-deps {self.PACKAGES}"
        self.assertIn(line, text)
        self.assertLess(text.index("uv pip install openai-whisper"), text.index(line))
        self.assertLess(text.index(line), text.index('set "UV_CONSTRAINT="'))


if __name__ == "__main__":
    unittest.main()
