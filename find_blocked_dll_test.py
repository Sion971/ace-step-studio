"""Tests of find-blocked-dll.py (run by CI; no Windows needed)."""
import importlib.util
import json
import pathlib

_spec = importlib.util.spec_from_file_location("find_blocked_dll", pathlib.Path(__file__).with_name("find-blocked-dll.py"))
fbd = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fbd)

FR = "Une stratégie de contrôle d’application a bloqué ce fichier."


def importer(errors):
    def load(name):
        if name in errors:
            raise errors[name]
    return load


def torch_folder(tmp_path):
    lib = tmp_path / "torch" / "lib"
    lib.mkdir(parents=True)
    for name in ("c10.dll", "shm.dll", "torch_cpu.dll", "readme.txt"):
        (lib / name).write_bytes(b"")
    return lib


def test_names_the_refused_file_and_not_the_one_that_needs_it(tmp_path):
    # torch gives the DLL it was loading, "or one of its dependencies": here shm.dll needs torch_cpu.dll, the refused one.
    lib = torch_folder(tmp_path)
    err = OSError(f'[WinError 4551] {FR} Error loading "{lib / "shm.dll"}" or one of its dependencies.')
    found = fbd.find(importer({"torch": err}), lambda p: p.name == "torch_cpu.dll", [FR])
    assert found == {"module": "torch", "files": [str(lib / "torch_cpu.dll")], "exact": True}


def test_gives_the_file_of_the_error_when_none_is_refused_alone(tmp_path):
    lib = torch_folder(tmp_path)
    err = OSError(f'[WinError 4551] {FR} Error loading "{lib / "shm.dll"}" or one of its dependencies.')
    assert fbd.find(importer({"torch": err}), lambda p: False, [FR]) == {
        "module": "torch", "files": [str(lib / "shm.dll")], "exact": False}


def test_reads_the_file_of_a_python_extension_behind_another_error(tmp_path):
    pyd = tmp_path / "torch" / "_C.cp312-win_amd64.pyd"
    pyd.parent.mkdir()
    pyd.write_bytes(b"")
    cause = ImportError(f"DLL load failed while importing _C: {FR}", name="torch._C", path=str(pyd))
    err = ImportError("failed to import")
    err.__cause__ = cause
    found = fbd.find(importer({"torch": err}), lambda p: p == pyd, [FR])
    assert found == {"module": "torch", "files": [str(pyd)], "exact": True}


def test_any_other_failure_is_not_a_refusal():
    for err in (ModuleNotFoundError("No module named 'torch'"), OSError("[WinError 126] Le module spécifié est introuvable."),
                RuntimeError("application control panel")):
        assert fbd.find(importer({"torch": err}), lambda p: True, [FR]) is None
    assert fbd.find(importer({}), lambda p: True, [FR]) is None


def test_the_last_line_is_the_answer(monkeypatch, capsys):
    monkeypatch.setattr(fbd, "find", lambda *a: {"module": "torch", "files": ["C:\\é\\c10.dll"], "exact": True})
    assert fbd.main() == fbd.EXIT_BLOCKED
    line = capsys.readouterr().out.strip().splitlines()[-1]
    assert line.isascii()  # whatever the console's code page
    assert json.loads(line)["files"] == ["C:\\é\\c10.dll"]
    monkeypatch.setattr(fbd, "find", lambda *a: None)
    assert fbd.main() == 0
