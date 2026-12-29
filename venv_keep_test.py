"""install.sh keeps the environment that works until the new one does (venv-keep.sh)."""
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
