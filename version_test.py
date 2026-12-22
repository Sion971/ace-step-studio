"""One version number: the two packages, their lock files, the About window and the changelog say the same."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def _json(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def test_the_same_version_everywhere():
    version = _json("app/package.json")["version"]
    for path in ("app/package-lock.json", "app/server/package.json", "app/server/package-lock.json"):
        assert _json(path)["version"] == version, path
    for path in ("app/package-lock.json", "app/server/package-lock.json"):
        assert _json(path)["packages"][""]["version"] == version, path
    released = re.search(r"^## (\d+\.\d+\.\d+)", (ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), re.M)
    assert released and released.group(1) == version


def test_no_version_written_by_hand_in_the_app():
    for path in ("app/components/SettingsModal.tsx", "app/server/src/routes/backup.ts"):
        lines = (ROOT / path).read_text(encoding="utf-8").splitlines()
        assert not [line for line in lines if "version" in line.lower() and re.search(r"\d+\.\d+\.\d+", line)], path
