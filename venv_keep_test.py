"""install.sh keeps the environment that works until the new one does (venv-keep.sh)."""
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def install(tmp_path, body):
    script = f'set -e\ncd "{tmp_path}"\n. "{ROOT}/venv-keep.sh"\nset_old_venv_aside\n{body}\n'
    return subprocess.run(["bash", "-c", script], capture_output=True, text=True)


def venv(tmp_path, name, text):
    (tmp_path / name).mkdir()
    (tmp_path / name / "which").write_text(text)


def folders(tmp_path):
    return {p.name: (p / "which").read_text() for p in tmp_path.iterdir()}


NEW = "mkdir .venv; echo -n new > .venv/which"


def test_a_failure_gives_the_former_environment_back(tmp_path):
    venv(tmp_path, ".venv", "old")
    for body in (f"{NEW}\nfalse", f"{NEW}\nexit 1", "false", f"{NEW}\nkill -INT $$", f"{NEW}\nkill -TERM $$"):
        r = install(tmp_path, body)
        assert r.returncode != 0 and folders(tmp_path) == {".venv": "old"}, body
        assert "ancien environnement" in r.stdout


def test_the_former_one_goes_once_the_new_one_works(tmp_path):
    venv(tmp_path, ".venv", "old")
    assert install(tmp_path, f"{NEW}\nforget_old_venv").returncode == 0
    assert folders(tmp_path) == {".venv": "new"}
    # What fails after that (npm...) does not touch it
    assert install(tmp_path, f"{NEW}\nforget_old_venv\nfalse").returncode == 1
    assert folders(tmp_path) == {".venv": "new"}


def test_a_computer_switched_off_halfway(tmp_path):
    venv(tmp_path, ".venv", "half")
    venv(tmp_path, ".venv.old", "old")
    install(tmp_path, "false")
    assert folders(tmp_path) == {".venv": "old"}


def test_cut_while_the_former_one_goes(tmp_path):
    # The new one is whole, the former one half deleted or still there: the new one stays, at the next install and at the next start.
    for then in ("set_old_venv_aside\nfalse", "settle_old_venv"):
        for leftover in (".venv.old", ".venv.trash"):
            venv(tmp_path, ".venv", "new")
            (tmp_path / ".venv" / ".studio-complete").touch()
            venv(tmp_path, leftover, "half")
            subprocess.run(["bash", "-c", f'set -e\ncd "{tmp_path}"\n. "{ROOT}/venv-keep.sh"\n{then}\n'], capture_output=True, text=True)
            assert folders(tmp_path)[".venv"] == "new", (then, leftover)
            assert ".venv.old" not in folders(tmp_path), (then, leftover)
            for f in tmp_path.iterdir():
                shutil.rmtree(f)


def test_the_new_one_is_marked_before_the_former_one_goes(tmp_path):
    venv(tmp_path, ".venv", "old")
    install(tmp_path, f"{NEW}\nrm() {{ :; }}\nmv() {{ exit 1; }}\nforget_old_venv")
    assert (tmp_path / ".venv" / ".studio-complete").exists()


def settle(tmp_path):
    return subprocess.run(["bash", "-c", f'set -e\ncd "{tmp_path}"\n. "{ROOT}/venv-keep.sh"\nsettle_old_venv'], capture_output=True, text=True)


def test_run_sh_gives_it_back_after_an_install_cut_short(tmp_path):
    assert settle(tmp_path).returncode == 0
    venv(tmp_path, ".venv", "half")
    venv(tmp_path, ".venv.old", "old")
    r = settle(tmp_path)
    assert r.returncode == 0 and "ancien environnement" in r.stdout
    assert folders(tmp_path) == {".venv": "old"}
    text = (ROOT / "run.sh").read_text(encoding="utf-8")
    assert text.index("\nsettle_old_venv") < text.index('if [ ! -d ".venv" ]')


def test_run_sh_leaves_an_install_under_way_alone(tmp_path, tmp_path_factory):
    venv(tmp_path, ".venv", "old")
    script = tmp_path_factory.mktemp("s") / "install.sh"
    script.write_text(f'set -e\ncd "{tmp_path}"\n. "{ROOT}/venv-keep.sh"\nset_old_venv_aside\n{NEW}\necho ready\nread -r _\nforget_old_venv\n')
    running = subprocess.Popen(["bash", str(script)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        assert running.stdout.readline() == "ready\n"
        r = settle(tmp_path)
        assert r.returncode == 1 and "install.sh" in r.stdout
        assert folders(tmp_path) == {".venv": "new", ".venv.old": "old"}
    finally:
        running.communicate("\n", timeout=20)
    assert folders(tmp_path) == {".venv": "new"}


def test_a_first_install(tmp_path):
    assert install(tmp_path, f"{NEW}\nforget_old_venv").returncode == 0
    assert folders(tmp_path) == {".venv": "new"}


def test_a_first_install_that_fails(tmp_path):
    assert install(tmp_path, f"{NEW}\nfalse").returncode == 1
    assert folders(tmp_path) == {".venv": "new"}


def test_install_sh_uses_it():
    text = (ROOT / "install.sh").read_text(encoding="utf-8")
    assert "rm -rf .venv\n" not in text
    order = [text.index(s) for s in ("\nset_old_venv_aside", "uv venv --python", "Vérification de torchcodec", "\nforget_old_venv", "=== 8. Node.js")]
    assert order == sorted(order)
