"""install.bat keeps the environment that works until the new one does (venv-keep.bat). The .bat files run in Wine, where there is one."""
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent
HOME = Path(tempfile.gettempdir()) / "wine-home"
WINE = shutil.which("wine")
needs_wine = pytest.mark.skipif(not WINE, reason="no Wine")


def lines(name):
    return (ROOT / name).read_text(encoding="ascii").splitlines()


def section():
    """install.bat from the environment to the point where the new one is complete."""
    text = lines("install.bat")
    start = next(i for i, l in enumerate(text) if l.startswith("REM === 4. "))
    end = next(i for i, l in enumerate(text) if l == ":deps_done")
    return text[start:end + 1]


def test_every_way_out_gives_the_former_environment_back():
    text = section()
    exits = [i for i, l in enumerate(text) if l.strip() == "exit /b 1"]
    assert len(exits) >= 9
    for i in exits:
        assert text[i - 1].strip() == "pause" and text[i - 2].strip() == "call venv-keep.bat back", text[i - 4:i + 1]


def test_the_packages_are_checked_before_the_former_one_goes():
    text = section()
    for start in ('uv pip install "transformers', 'if not "%CUDA_VERSION%"=="rocm" uv pip install "torchao', "uv pip install -e ACE-Step-1.5/ --no-deps"):
        i = next(i for i, l in enumerate(text) if l.startswith(start))
        assert text[i + 1].startswith("if errorlevel 1 goto :deps_failed"), start


def test_run_bat_gives_it_back_after_an_installation_cut_short():
    text = "\n".join(lines("run.bat"))
    assert text.index("venv-keep.bat back") < text.index('if not exist ".venv\\Scripts\\python.exe"')


def put(root, name, text):
    (root / name / "Scripts").mkdir(parents=True)
    (root / name / "Scripts" / "which").write_text(text)


def state(root):
    return {p.name: (p / "Scripts" / "which").read_text() for p in root.iterdir() if p.name.startswith(".venv")}


def cmd(root, script):
    HOME.mkdir(exist_ok=True)
    (root / "t.bat").write_bytes("\r\n".join(["@echo off", *script, ""]).encode("ascii"))
    return subprocess.run([WINE, "cmd", "/c", "t.bat"], cwd=root, capture_output=True, text=True, stdin=subprocess.DEVNULL,
                          env={"PATH": "/usr/bin:/bin", "HOME": str(HOME), "WINEDEBUG": "-all", "LANG": "C.UTF-8"}, timeout=120)


@pytest.fixture
def root(tmp_path):
    shutil.copy(ROOT / "venv-keep.bat", tmp_path)
    return tmp_path


NEW = ["mkdir .venv\\Scripts", "<nul set /p =new> .venv\\Scripts\\which"]
KEEP = "call venv-keep.bat "


@needs_wine
def test_aside_back_done(root):
    put(root, ".venv", "old")
    cmd(root, [KEEP + "aside", *NEW])
    assert {k: v.strip() for k, v in state(root).items()} == {".venv": "new", ".venv.old": "old"}
    cmd(root, [KEEP + "back"])
    assert state(root) == {".venv": "old"}
    cmd(root, [KEEP + "aside", *NEW, KEEP + "done", KEEP + "back"])  # what fails after "done" changes nothing
    assert {k: v.strip() for k, v in state(root).items()} == {".venv": "new"}


@needs_wine
def test_cut_short_then_installed_again(root):
    put(root, ".venv", "half")
    put(root, ".venv.old", "old")
    cmd(root, [KEEP + "aside", KEEP + "back"])
    assert state(root) == {".venv": "old"}


@needs_wine
@pytest.mark.parametrize("then", ["back", "aside"])
def test_the_former_one_could_not_go(root, then):
    # Windows refused to rename .venv.old at "done" (a file in use): the next start deleted the new environment.
    put(root, ".venv", "new")
    (root / ".venv" / ".studio-complete").touch()
    put(root, ".venv.old", "old")
    cmd(root, [KEEP + then])
    assert state(root) == ({".venv": "new"} if then == "back" else {".venv.old": "new"})


@needs_wine
def test_done_marks_the_new_one(root):
    put(root, ".venv", "old")
    cmd(root, [KEEP + "aside", *NEW, KEEP + "done"])
    assert (root / ".venv" / ".studio-complete").exists()


@needs_wine
def test_a_first_installation(root):
    r = cmd(root, [KEEP + "aside", "if errorlevel 1 echo BAD", *NEW, KEEP + "back", KEEP + "done"])
    assert "BAD" not in r.stdout and {k: v.strip() for k, v in state(root).items()} == {".venv": "new"}


# install.bat itself, with a false uv and a false Python: uv fails at the step named.
@needs_wine
@pytest.mark.parametrize("fails", ["venv --python", "torch==", "transformers", "torchao", "ACE-Step-1.5/ --no-deps", None])
def test_install_bat(root, fails):
    put(root, ".venv", "old")
    text = "\n".join(section())
    text = re.sub(r"(?m)^(if [^\n]*? )?uv (?=venv|pip)", lambda m: f"{m[1] or ''}call uv.bat ", text)
    text = text.replace(".venv\\Scripts\\python.exe", "call python.bat").replace("where curl", "where no-such-program")
    text = text.replace("pause\n", "echo PAUSE\n")
    text = re.sub(r"(?m)^for /f.*python\.bat.*$", "rem", text)
    (root / "uv.bat").write_bytes("\r\n".join([
        "@echo off", "echo UV %*>> uv.log",
        'if "%1"=="venv" mkdir .venv\\Scripts', 'if "%1"=="venv" echo new> .venv\\Scripts\\which',
        'if "%1"=="venv" echo @exit /b 0 > .venv\\Scripts\\activate.bat',
        *([f'echo %* | findstr /c:"{fails}" >nul', "if not errorlevel 1 exit /b 1"] if fails else []),
        "exit /b 0", ""]).encode("ascii"))
    (root / "python.bat").write_bytes(b"@exit /b 0\r\n")
    head = ["setlocal enabledelayedexpansion", 'set "TEMP=%CD%"', "set CUDA_VERSION=cu130", "set CUDA_NAME=CUDA", "set TORCH_VERSION=2", "set TORCHAUDIO_VERSION=2"]
    r = cmd(root, [*head, *text.split("\n"), "echo THE END"])
    seen = {k: v.strip() for k, v in state(root).items()}
    log = (root / "uv.log").read_text() if (root / "uv.log").exists() else ""
    if fails:
        assert fails in log and "THE END" not in r.stdout, r.stdout
        assert seen == {".venv": "old"}, r.stdout
        assert "PAUSE" in r.stdout
    else:
        assert "THE END" in r.stdout, r.stdout
        assert seen == {".venv": "new"}
