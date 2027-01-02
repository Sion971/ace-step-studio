"""run.sh --port without a number stopped without a word; run.bat went on with an empty port."""
import re
import subprocess
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent


@pytest.mark.parametrize("args", [["--port"], ["--port", "abc"], ["--port", "--no-lm"], ["--port", "70000"]])
def test_a_port_that_is_not_one_is_told(args):
    out = subprocess.run(["bash", str(HERE / "run.sh"), *args], capture_output=True, text=True, timeout=20)
    assert out.returncode == 1
    assert "--port" in out.stdout


def test_a_port_is_taken():
    out = subprocess.run(["bash", str(HERE / "run.sh"), "--port", "3005", "--help"], capture_output=True, text=True, timeout=20)
    assert out.returncode == 0 and "--port" in out.stdout


def test_run_bat_looks_at_it_too():
    text = (HERE / "run.bat").read_text(encoding="utf-8", errors="replace")
    assert 'if /i "%~1"=="--port" goto :take_port' in text
    block = re.search(r"^:take_port\n.*?^goto :parse_args", text, re.S | re.M).group(0)
    assert block.count("goto :bad_port") == 4
    assert re.search(r"^:bad_port\n(?:echo .*\n)+pause\nexit /b 1", text, re.M)
