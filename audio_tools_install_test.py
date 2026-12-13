"""Checks on the audio tools (Demucs and basic-pitch), installed in the engine's environment.

Run: python3 -m unittest audio_tools_install_test
"""
import importlib.util
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REQS = ROOT / "audio-tools-requirements.txt"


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


def constraint_names():
    return set(pins(read(ROOT / "python-constraints.txt")))


class RequirementsTests(unittest.TestCase):
    def test_every_package_is_pinned_and_basic_pitch_is_there(self):
        p = pins(read(REQS))
        self.assertTrue(all("==" in line for line in p.values()), p)
        self.assertEqual(p["basic-pitch"], "basic-pitch==0.4.0")
        self.assertEqual(p["demucs"], "demucs==4.1.0")
        self.assertEqual(p["onnxruntime"], "onnxruntime==1.32.0")
        self.assertEqual(p["resampy"], "resampy==0.4.2")

    def test_no_scikit_learn(self):
        # basic-pitch converts without it (only librosa.segment / decompose and mir_eval.segment use it). Installed,
        # peft and lightning load it when the engine starts, and Smart App Control then refused its DLLs
        # (_pairwise_fast, _radius_neighbors_classmode) on 13 Dec 2026: the engine's own check waited for it.
        self.assertNotIn("scikit-learn", pins(read(REQS)))
        self.assertNotIn("sklearn", CheckImportsTests().groups()["tools"])

    def test_nothing_the_engine_already_pins_and_never_tensorflow_or_torch(self):
        p = pins(read(REQS))
        self.assertEqual(set(p) & constraint_names(), set())
        for name in ("torch", "numpy", "setuptools", "tensorflow"):
            self.assertNotIn(name, p)

    def test_the_old_audio_tools_environment_is_gone(self):
        self.assertFalse((ROOT / "app/server/setup-demucs-venv.sh").exists())
        self.assertFalse((ROOT / "app/server/audio-tools-requirements.txt").exists())
        self.assertFalse((ROOT / "app/server/setup-basic-pitch-venv.sh").exists())


class InstallerTests(unittest.TestCase):
    LINE = "uv pip install --no-deps -r audio-tools-requirements.txt"

    def test_install_sh_adds_the_tools_to_the_engine_after_whisper(self):
        text = read(ROOT / "install.sh")
        self.assertIn(self.LINE, text)
        self.assertLess(text.index("uv pip install openai-whisper"), text.index(self.LINE))
        self.assertLess(text.index(self.LINE), text.index("unset UV_CONSTRAINT"))

    def test_install_bat_adds_the_tools_to_the_engine_after_whisper(self):
        text = read(ROOT / "install.bat")
        self.assertIn(self.LINE, text)
        self.assertLess(text.index("uv pip install openai-whisper"), text.index(self.LINE))
        self.assertLess(text.index(self.LINE), text.index('set "UV_CONSTRAINT="'))

    def test_both_patch_resampy_after_installing_it(self):
        for name, python in (("install.sh", ".venv/bin/python patch-resampy.py"), ("install.bat", ".venv\\Scripts\\python.exe patch-resampy.py")):
            text = read(ROOT / name)
            self.assertIn(python, text, name)
            self.assertLess(text.index(self.LINE), text.index(python), name)

    def test_no_separate_environment_any_more(self):
        for name in ("install.sh", "install.bat"):
            text = code(read(ROOT / name), "rem" if name.endswith(".bat") else "#").lower()
            for word in ("setup-demucs-venv", "uv venv --python 3.12 .venv-demucs", "python3.11", "deadsnakes", "tensorflow", "basic-pitch[onnx]"):
                self.assertNotIn(word, text, f"{word} in {name}")

    def test_install_sh_removes_the_old_environments_only_once_the_engine_has_both_tools(self):
        text = read(ROOT / "install.sh")
        check_at = text.index('.venv/bin/python -c "$AUDIO_TOOLS_CHECK"')
        for old in ('rm -rf "app/server/demucs-venv"', 'rm -rf "app/server/basic-pitch-venv"'):
            self.assertLess(check_at, text.index(old))
        check = text[text.index('AUDIO_TOOLS_CHECK="'):check_at]
        self.assertIn("import demucs.api", check)
        self.assertIn("from basic_pitch.inference import predict", check)

    def test_install_bat_removes_the_old_environments_only_once_the_engine_has_both_tools(self):
        text = read(ROOT / "install.bat")
        check = '.venv\\Scripts\\python.exe -c "import demucs.api; import basic_pitch.inference"'
        check_at = text.index(check)
        for old in ('rmdir /s /q ".venv-demucs"', 'rmdir /s /q ".venv-basicpitch"'):
            self.assertLess(check_at, text.index(old))
        between = text[check_at:text.index('rmdir /s /q ".venv-demucs"')]
        self.assertIn("if errorlevel 1 goto", between)

    def test_both_have_12_steps(self):
        for name in ("install.sh", "install.bat"):
            labels = re.findall(r"\[\d+b?/(\d+)\]", read(ROOT / name))
            self.assertTrue(labels, name)
            self.assertEqual(set(labels), {"12"}, name)


class CheckImportsTests(unittest.TestCase):
    TOOLS = ("demucs.api", "lameenc", "sphn", "onnxruntime", "soxr", "resampy", "basic_pitch.inference")

    def groups(self):
        spec = importlib.util.spec_from_file_location("check_imports", ROOT / "check-imports.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return {k: [m for m, _ in v] for k, v in mod.MODULES.items()}

    def test_the_audio_tools_have_their_own_group_not_the_engine_one(self):
        # Their install is optional: a missing package must never make the engine's check fail.
        groups = self.groups()
        for m in self.TOOLS:
            self.assertIn(m, groups["tools"])
            self.assertNotIn(m, groups["main"])

    def run_tools(self, tmp, fakes):
        import subprocess, sys  # noqa: E401
        for name, body in fakes.items():
            (Path(tmp) / f"{name}.py").write_text(body)
        return subprocess.run([sys.executable, str(ROOT / "check-imports.py"), "tools"], capture_output=True, text=True,
                              env={"PYTHONPATH": str(tmp), "PATH": ""})

    def test_missing_or_broken_tools_do_not_make_anyone_wait(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            proc = self.run_tools(tmp, {"resampy": "raise ModuleNotFoundError(\"No module named 'pkg_resources'\", name='pkg_resources')\n"})
        self.assertEqual(proc.returncode, 0, proc.stdout)
        self.assertIn("indisponible", proc.stdout.lower())

    def test_a_smart_app_control_refusal_of_a_tool_still_waits(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            proc = self.run_tools(tmp, {"lameenc": "raise ImportError('DLL load failed: Une strategie de controle d application a bloque ce fichier')\n"})
        self.assertEqual(proc.returncode, 1, proc.stdout)
        self.assertIn("Smart App Control", proc.stdout)

    def test_install_and_run_check_the_tools_group_with_the_engine_python(self):
        self.assertIn(".venv\\Scripts\\python.exe check-imports.py tools", read(ROOT / "install.bat"))
        self.assertIn('"%PYTHON_PATH%" "%SCRIPT_DIR%check-imports.py" tools', read(ROOT / "run.bat"))


class OldEnvironmentsTests(unittest.TestCase):
    def test_install_bat_removes_them_after_the_final_check(self):
        text = read(ROOT / "install.bat")
        self.assertLess(text.index(":sac_done"), text.index('rmdir /s /q ".venv-demucs"'))

    def test_install_bat_warns_when_resampy_cannot_be_fixed(self):
        text = read(ROOT / "install.bat")
        at = text.index("patch-resampy.py")
        self.assertIn("if errorlevel 1 echo", text[at:at + 400])

    def test_run_bat_points_to_the_old_environments_only_while_they_exist(self):
        text = read(ROOT / "run.bat")
        self.assertIn('if exist "%SCRIPT_DIR%.venv-demucs\\Scripts\\python.exe" set "DEMUCS_PYTHON_PATH=', text)
        self.assertNotIn('\nset "DEMUCS_PYTHON_PATH=', text)


class FfprobeTests(unittest.TestCase):
    """ffprobe only reads song lengths; refused by Smart App Control, the server reads them with Python.
    Waiting for it made install.bat retry for 6 minutes and run.bat for up to 20, for nothing."""

    def test_install_bat_reports_ffprobe_without_waiting(self):
        text = read(ROOT / "install.bat")
        at = text.index('if exist "ffmpeg\\ffprobe.exe" (')
        block = text[at:text.index("\n)\n", at)]
        self.assertNotIn("SAC_BAD", block)
        self.assertIn("[ffprobe]", block)

    def test_run_bat_does_not_wait_for_ffprobe(self):
        text = read(ROOT / "run.bat")
        start = text.index("\n:sac_wait\n")
        loop = text[start:text.index("\n:sac_wait_giveup\n", start)]
        self.assertNotIn("ffprobe.exe", loop)


if __name__ == "__main__":
    unittest.main()
