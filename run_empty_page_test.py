"""A page left empty by a power cut or a frozen computer is built again (seen on 2026-12-30: every file of app/dist had 0 bytes,
more recent than the sources, so run.sh served a blank page at each start)."""
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def stale(tmp_path, **files):
    block = re.search(r"^frontend_is_stale\(\) \{.*?^\}", (ROOT / "run.sh").read_text(encoding="utf-8"), re.M | re.S)
    (tmp_path / "app" / "dist" / "assets").mkdir(parents=True)
    for name, text in files.items():
        (tmp_path / "app" / "dist" / ("index.html" if name == "page" else "assets/index-a1.js")).write_text(text)
    return subprocess.run(["bash", "-c", f"{block.group(0)}\nfrontend_is_stale"], cwd=tmp_path).returncode == 0


def test_an_empty_page_is_built_again(tmp_path):
    assert stale(tmp_path, page="", code="x")


def test_an_empty_script_too(tmp_path):
    assert stale(tmp_path, page="<html>", code="")


def test_a_whole_page_is_kept(tmp_path):
    assert not stale(tmp_path, page="<html>", code="x")


def test_run_bat_builds_it_again_too():
    bat = (ROOT / "run.bat").read_text(encoding="utf-8")
    check = bat.index('do if %%~zF==0 set "FRONT_BUILD=1"')
    assert "app\\dist" in bat[bat.rindex("\n", 0, check):check]
    assert check < bat.index("if not defined FRONT_BUILD goto :front_done")
