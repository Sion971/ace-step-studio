"""Tests of gradio-page.py (the engine's own page, installed only when asked for) and of what calls it."""
import importlib.util
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("gradio_page", ROOT / "gradio-page.py")
page = importlib.util.module_from_spec(spec)
spec.loader.exec_module(page)


@pytest.fixture
def studio(tmp_path, monkeypatch):
    (tmp_path / "page-requirements.txt").write_text("gradio==6.2.0\n")
    monkeypatch.setattr(page, "ROOT", tmp_path)
    monkeypatch.setattr(page, "find_uv", lambda: "uv")
    calls = []

    def run(command, **_):
        calls.append(command)
        target = Path(command[command.index("--target") + 1])
        (target / "gradio").mkdir(parents=True)
        return subprocess.CompletedProcess(command, run.code)

    run.code = 0
    monkeypatch.setattr(page.subprocess, "run", run)
    return tmp_path, calls, run


def test_installed_once_beside_the_studio_s_packages(studio):
    root, calls, _ = studio
    assert page.prepare(ask=lambda _: "") == 0
    assert (root / "page-packages/gradio").is_dir()
    assert "--no-deps" in calls[0] and sys.executable in calls[0]
    assert page.prepare(ask=lambda _: pytest.fail("asked again")) == 0
    assert len(calls) == 1


def test_installed_again_when_the_versions_change(studio):
    root, calls, _ = studio
    page.prepare(ask=lambda _: "o")
    (root / "page-packages/old").mkdir()
    (root / "page-requirements.txt").write_text("gradio==6.3.0\n")
    assert page.prepare(ask=lambda _: "o") == 0
    assert len(calls) == 2 and not (root / "page-packages/old").exists()


def test_no_means_no(studio):
    root, calls, _ = studio
    assert page.prepare(ask=lambda _: "n") == 1
    assert calls == [] and not (root / "page-packages").exists()


def test_a_failed_download_leaves_nothing_behind(studio):
    root, _, run = studio
    run.code = 2
    assert page.prepare(ask=lambda _: "") == 1
    assert [p.name for p in root.iterdir()] == ["page-requirements.txt"]


def test_without_uv_it_says_so(studio, monkeypatch, capsys):
    monkeypatch.setattr(page, "find_uv", lambda: None)
    assert page.prepare(ask=lambda _: "") == 1
    assert "uv" in capsys.readouterr().out


def test_gradio_is_not_in_the_studio_s_install():
    pins = (ROOT / "python-constraints.txt").read_text()
    needed = [l for l in (ROOT / "page-requirements.txt").read_text().splitlines() if l and l[0] != "#"]
    assert all(re.fullmatch(r"[a-z0-9-]+==[0-9][0-9a-z.]*", l) for l in needed)
    assert not re.search(r"^gradio", pins, re.M)
    for line in needed:  # a package on both sides (tomlkit, which hatchling brings too) has one version
        both = re.search(rf"^{re.escape(line.split('==')[0])}==.*$", pins, re.M)
        assert both is None or both.group(0) == line
    for name in ("install.sh", "install.bat"):
        assert not re.search(r"^\s*(uv )?pip install .*gradio|^[^#\n]*gradio==", re.sub(r"(?im)^\s*(rem|#).*$", "", (ROOT / name).read_text(encoding="utf-8")), re.M), name


def test_everything_the_page_s_packages_need_is_there():
    """Installed with --no-deps: what one of them needs must be in the list, or in the Studio's environment."""
    from importlib import metadata

    from packaging.requirements import Requirement

    packages = ROOT / "page-packages"
    if not packages.is_dir():
        pytest.skip("page-packages is not installed here (the CI installs it)")
    installed = {re.sub(r"[-_.]+", "-", d.metadata["Name"]).lower(): d.version
                 for path in (sys.path, [str(packages)]) for d in metadata.distributions(path=path)}
    missing = []
    for dist in metadata.distributions(path=[str(packages)]):
        for need in map(Requirement, dist.requires or []):
            if need.marker is None or need.marker.evaluate({"extra": ""}):
                version = installed.get(re.sub(r"[-_.]+", "-", need.name).lower())
                if version is None or not need.specifier.contains(version, prereleases=True):
                    missing.append(f"{dist.metadata['Name']} needs {need}, here: {version}")
    assert missing == []


def test_both_launchers_prepare_the_page_then_put_it_first():
    for name in ("run.sh", "run.bat"):
        text = (ROOT / name).read_text(encoding="utf-8")
        block = text[text.index("gradio-page.py"):]
        assert block.index("PYTHONPATH") < block.index("-m acestep.acestep_v15_pipeline"), name
        assert "page-packages" in block, name
        assert 0 < block.index("ACESTEP_SMALL_GPU_STREAM") < block.index("-m acestep.acestep_v15_pipeline"), name


def test_run_bat_reads_what_it_sets_in_the_gradio_only_block():
    # cmd replaces %VAR% when it reads the whole ( ... ) block: a variable set inside is still empty there, !VAR! is not.
    # --init_llm "%INIT_LLM_ARG%" reached the engine as "", so the page started without its language model.
    text = (ROOT / "run.bat").read_text(encoding="utf-8")
    block = text[text.index("REM === Gradio-only mode"):text.index("goto :end", text.index("REM === Gradio-only mode"))]
    set_here = set(re.findall(r'\bset "(\w+)=', block))
    assert "INIT_LLM_ARG" in set_here
    assert not set_here & set(re.findall(r"%(\w+)%", block))
