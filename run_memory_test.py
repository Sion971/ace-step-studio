"""run.sh starts everything (engine, Whisper, Demucs) without numpy's huge pages; a value set by the user is kept.

Measured in the engine at one instant (2026-12-29): 40 MB in huge pages 2.5 and 3.1 s, every attempt to tidy the memory having failed;
in small pages 0.03 s.
"""
import re
import subprocess
from pathlib import Path

import pytest

RUN = Path(__file__).resolve().parent / "run.sh"


@pytest.mark.parametrize("given, seen", [(None, "0"), ("1", "1")])
def test_numpy_does_not_ask_for_huge_pages(given, seen):
    line = re.search(r"^export NUMPY_MADVISE_HUGEPAGE=.*$", RUN.read_text(encoding="utf-8"), re.M)
    assert line
    env = {"PATH": "/usr/bin:/bin", **({"NUMPY_MADVISE_HUGEPAGE": given} if given else {})}
    out = subprocess.run(["bash", "-c", line.group(0) + "\necho $NUMPY_MADVISE_HUGEPAGE"], env=env, capture_output=True, text=True)
    assert out.stdout.strip() == seen
