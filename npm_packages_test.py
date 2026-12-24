"""A `git pull` that brings a new npm package must install it at the next launch (run.sh, run.bat)."""
import pathlib
import re
import subprocess

HERE = pathlib.Path(__file__).parent


def launch(root, npm="exit 0"):
    """Runs run.sh's own function in `root` with a fake npm; returns the folders npm ran in, and the output."""
    function = re.search(r"^npm_packages\(\) \{.*?^\}", (HERE / "run.sh").read_text(), re.M | re.S).group(0)
    log = root / "npm.log"
    log.write_text("")
    script = f'npm() {{ echo "$PWD $*" >> "{log}"; mkdir -p node_modules; {npm}; }}\n{function}\nnpm_packages app interface\necho "after"'
    out = subprocess.run(["bash", "-c", f"set -e\n{script}"], cwd=root, capture_output=True, text=True)
    return log.read_text().splitlines(), out


def studio(tmp_path):
    (tmp_path / "app").mkdir()
    (tmp_path / "app/package-lock.json").write_text("{1}")
    return tmp_path


def test_installs_at_first_then_only_when_the_list_changes(tmp_path):
    root = studio(tmp_path)
    assert len(launch(root)[0]) == 1
    assert launch(root)[0] == []
    (root / "app/package-lock.json").write_text("{2}")
    ran, _ = launch(root)
    assert len(ran) == 1 and "--no-save" in ran[0]  # the tracked lock file is left alone, or the next git pull would refuse
    assert launch(root)[0] == []


def test_a_failure_with_packages_there_does_not_stop_the_studio_and_is_tried_again(tmp_path):
    root = studio(tmp_path)
    (root / "app/node_modules").mkdir()
    ran, out = launch(root, npm="return 1")
    assert len(ran) == 1 and "after" in out.stdout and "ATTENTION" in out.stdout
    assert len(launch(root)[0]) == 1


def test_both_launchers_do_it_for_the_two_folders_before_building():
    sh = (HERE / "run.sh").read_text()
    assert sh.index("npm_packages app ") < sh.index("npm_packages app/server ") < sh.index("frontend_is_stale()")
    bat = (HERE / "run.bat").read_text(encoding="utf-8", errors="replace")
    assert bat.index('call :npm_packages "app"') < bat.index('call :npm_packages "app\\server"') < bat.index("vite build")
    sub = bat[bat.index("\n:npm_packages"):]
    assert "fc /b" in sub and 'call "%SCRIPT_DIR%node\\npm.cmd" install --no-save' in sub
