"""patch-resampy.py: resampy without pkg_resources (setuptools 82 and later), like patch-pytorch-wavelets.py.

Run: python3 -m pytest -q patch_resampy_test.py
"""
import importlib.util
import subprocess
import sys
import textwrap
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = HERE / "patch-resampy.py"

ORIGINAL = textwrap.dedent('''\
    import numpy as np
    import pkg_resources
    import sys

    FILTER_CACHE = dict()


    def load_filter(filter_name):
        if filter_name not in FILTER_CACHE:
            fname = os.path.join('data',
                                 os.path.extsep.join([filter_name, 'npz']))

            data = np.load(pkg_resources.resource_filename(__name__, fname))
            FILTER_CACHE[filter_name] = data['half_window'], data['precision'], data['rolloff']

        return FILTER_CACHE[filter_name]
''')


def fake_resampy(root: Path, body: str = ORIGINAL) -> Path:
    pkg = root / "resampy"
    pkg.mkdir()
    (pkg / "__init__.py").write_text("raise ImportError('importing resampy must not be needed to patch it')\n")
    (pkg / "filters.py").write_text(body)
    return pkg / "filters.py"


def run(root: Path):
    return subprocess.run([sys.executable, str(SCRIPT)], capture_output=True, text=True,
                          env={"PYTHONPATH": str(root), "PATH": ""})


def test_patches_the_two_lines_without_importing_resampy(tmp_path):
    filters = fake_resampy(tmp_path)
    proc = run(tmp_path)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    text = filters.read_text()
    assert "pkg_resources" not in text
    assert "import importlib.resources" in text
    assert "np.load(importlib.resources.files(__package__).joinpath(fname))" in text


def test_is_idempotent(tmp_path):
    filters = fake_resampy(tmp_path)
    run(tmp_path)
    once = filters.read_text()
    proc = run(tmp_path)
    assert proc.returncode == 0 and filters.read_text() == once
    assert "deja" in proc.stdout.lower()


def test_leaves_an_unknown_version_alone_and_says_so(tmp_path):
    filters = fake_resampy(tmp_path, "import pkg_resources\nX = pkg_resources.something_else()\n")
    proc = run(tmp_path)
    assert proc.returncode == 1
    assert filters.read_text() == "import pkg_resources\nX = pkg_resources.something_else()\n"


def test_no_resampy_is_not_an_error(tmp_path):
    proc = run(tmp_path)
    assert proc.returncode == 0 and "absent" in proc.stdout.lower()


def test_the_patched_file_still_loads_its_data(tmp_path):
    filters = fake_resampy(tmp_path)
    (tmp_path / "resampy" / "__init__.py").write_text("")
    data = tmp_path / "resampy" / "data"
    data.mkdir()
    import numpy as np  # noqa: PLC0415
    np.savez(data / "kaiser_best.npz", half_window=np.ones(3), precision=9, rolloff=0.9)
    run(tmp_path)
    code = "import os, resampy.filters as f; f.os = os; print(f.load_filter('kaiser_best')[1])"
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env={"PYTHONPATH": str(tmp_path), "PATH": ""})
    assert out.stdout.strip() == "9", out.stderr


def test_a_hard_linked_copy_is_left_alone(tmp_path):
    # uv installs files as hard links to its cache: patching in place would also change the cache's copy.
    filters = fake_resampy(tmp_path)
    cache_copy = tmp_path / "cache-filters.py"
    import os  # noqa: PLC0415
    os.link(filters, cache_copy)
    run(tmp_path)
    assert "pkg_resources" not in filters.read_text()
    assert cache_copy.read_text() == ORIGINAL
