"""Tests of check-flash-attn.py (run by CI; no card, no Windows needed)."""
import importlib.util
import pathlib
import sys

_spec = importlib.util.spec_from_file_location("check_flash_attn", pathlib.Path(__file__).with_name("check-flash-attn.py"))
cfa = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cfa)

FR = "Une stratégie de contrôle d’application a bloqué ce fichier."  # as Windows words it, typographic apostrophe


def test_a_dll_blocked_by_windows_is_told_apart():
    err = ImportError(f"DLL load failed while importing flash_attn_2_cuda: {FR}")
    assert cfa.blocked_by_policy(err, [FR])
    assert cfa.blocked_by_policy(ImportError("DLL load failed: An Application Control policy has blocked this file."), [])


def test_a_missing_architecture_is_not_a_policy_block():
    assert not cfa.blocked_by_policy(RuntimeError("CUDA error: no kernel image is available for execution on the device"), [FR])
    assert not cfa.blocked_by_policy(ImportError("DLL load failed while importing flash_attn_2_cuda: Le module spécifié est introuvable."), [FR])


def test_exit_codes(monkeypatch, capsys):
    monkeypatch.setattr(cfa, "run_probe", lambda: None)
    assert cfa.main() == 0
    monkeypatch.setattr(cfa, "run_probe", lambda: (_ for _ in ()).throw(ImportError(f"DLL load failed: {FR}")))
    monkeypatch.setattr(cfa, "policy_messages", lambda: [FR])
    assert cfa.main() == cfa.EXIT_POLICY
    monkeypatch.setattr(cfa, "run_probe", lambda: (_ for _ in ()).throw(RuntimeError("no kernel image is available")))
    assert cfa.main() == 1
    assert "no kernel image" in capsys.readouterr().out  # the reason is shown on one line


def test_policy_messages_are_the_english_one_off_windows():
    if sys.platform != "win32":
        assert cfa.policy_messages() == ["An Application Control policy has blocked this file"]
