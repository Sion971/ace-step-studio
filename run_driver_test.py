"""run.sh stops, and says to restart, when the NVIDIA driver was updated while the computer was on (seen on 2026-12-29).

The old driver is still in memory, the files on the disk are the new ones: PyTorch then fails on the card, and the engine went on on the
processor (5 minutes to encode a song) before an unreadable error.
"""
import re
import subprocess
from pathlib import Path

import pytest

RUN = Path(__file__).resolve().parent / "run.sh"
MISMATCH = "Failed to initialize NVML: Driver/library version mismatch\nNVML library version: 620.85"


def launched(tmp_path, answer, code, mode="stream"):
    block = re.search(r"^# --- pilote NVIDIA.*?^# --- fin du pilote NVIDIA", RUN.read_text(encoding="utf-8"), re.M | re.S)
    assert block
    if answer is not None:
        tool = tmp_path / "nvidia-smi"
        tool.write_text(f"#!/bin/sh\ncat <<'X'\n{answer}\nX\nexit {code}\n")
        tool.chmod(0o755)
    return subprocess.run(["bash", "-c", f"set -eo pipefail\n{block.group(0)}\necho launched"], capture_output=True, text=True,
                          env={"PATH": f"{tmp_path}:/usr/bin:/bin", "HW_MODE": mode})


def test_a_driver_updated_since_the_start_of_the_computer_is_named(tmp_path):
    out = launched(tmp_path, MISMATCH, 18)
    assert out.returncode == 1 and "launched" not in out.stdout
    assert "redémarre" in out.stdout.lower() and "restart" in out.stdout.lower()


@pytest.mark.parametrize("answer, code, mode", [
    ("NVIDIA-SMI 620.85.02", 0, "stream"),
    ("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.", 9, "gpu"),
    (None, 0, "rocm"),
    (MISMATCH, 18, "cpu"),
])
def test_anything_else_starts_as_before(tmp_path, answer, code, mode):
    out = launched(tmp_path, answer, code, mode)
    assert out.returncode == 0 and out.stdout == "launched\n"


def test_started_from_the_shortcut_without_a_terminal_it_is_said_in_a_notification(tmp_path):
    seen = tmp_path / "seen"
    tool = tmp_path / "notify-send"
    tool.write_text(f'#!/bin/sh\necho "$@" > {seen}\n')
    tool.chmod(0o755)
    launched(tmp_path, MISMATCH, 18)
    assert "restart the computer" in seen.read_text()
