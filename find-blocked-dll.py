#!/usr/bin/env python3
"""Quel fichier natif du moteur Windows refuse-t-il ? (lance par le serveur du Studio quand le moteur s'arrete au demarrage)

Usage : python find-blocked-dll.py

Smart App Control peut refuser une DLL non signee (docs/troubleshooting/installation.md, section 46). L'erreur de torch
nomme la DLL qu'il chargeait, "or one of its dependencies" : pas forcement celle que Windows refuse. Ce script importe
les modules du moteur un par un et, au premier refus, essaie seul chaque fichier natif du meme dossier.

  0 : aucun refus de Windows.
  3 : un fichier est refuse. La derniere ligne est du JSON (ASCII) : module, files, exact. exact vaut false quand le
      fichier refuse peut etre une dependance de celui qui est nomme.
"""
import importlib
import importlib.util
import json
import pathlib
import re
import sys

EXIT_BLOCKED = 3
POLICY_ERROR = 4551
# Ce que le moteur importe avant d'etre pret. flash_attn n'y est pas : refuse, il est remplace.
MODULES = ("torch", "torchaudio", "regex", "numba", "soundfile", "safetensors", "tokenizers", "transformers", "peft", "scipy", "diffusers")
DONT_RESOLVE_DLL_REFERENCES = 0x1


def _load_sibling(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), pathlib.Path(__file__).with_name(f"{name}.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


_flash = _load_sibling("check-flash-attn")  # le texte de Windows pour un refus, dans la langue du systeme


def chain(err):
    """L'erreur et celles qu'elle cache (numba : "failed to import")."""
    while err is not None:
        yield err
        err = err.__cause__ or err.__context__


def refused(err, messages):
    return getattr(err, "winerror", None) == POLICY_ERROR or f"[WinError {POLICY_ERROR}]" in str(err) \
        or _flash.blocked_by_policy(err, messages)


def file_of(err):
    """Le fichier que nomme l'erreur : celui d'un module Python (.pyd), ou la DLL que torch chargeait."""
    path = getattr(err, "path", None)
    if not path:
        named = re.search(r'Error loading "([^"]+)"', str(err))
        path = named.group(1) if named else getattr(err, "filename", None)
    return pathlib.Path(path) if path else None


def windows_refuses(path):
    """Charge ce fichier seul, sans ceux dont il depend, et dit si Windows le refuse."""
    import ctypes
    load = ctypes.WinDLL("kernel32", use_last_error=True).LoadLibraryExW
    load.argtypes, load.restype = [ctypes.c_wchar_p, ctypes.c_void_p, ctypes.c_uint32], ctypes.c_void_p
    return not load(str(path), None, DONT_RESOLVE_DLL_REFERENCES) and ctypes.get_last_error() == POLICY_ERROR


def find(load, is_refused, messages):
    """Le premier module que Windows refuse, avec les fichiers en cause ; None s'il n'y en a pas."""
    for module in MODULES:
        try:
            load(module)
        except BaseException as exc:
            err = next((e for e in chain(exc) if refused(e, messages)), None)
            if err is None:
                continue
            named = file_of(err)
            if named is None:
                return {"module": module, "files": [], "exact": False}
            folders = {named.parent, *(p / "lib" for p in named.parents if p.name == "torch")}
            natives = sorted(f for d in folders if d.is_dir() for f in d.iterdir() if f.suffix.lower() in (".dll", ".pyd"))
            files = [str(f) for f in natives if is_refused(f)]
            return {"module": module, "files": files or [str(named)], "exact": bool(files)}
    return None


def main():
    found = find(importlib.import_module, windows_refuses, _flash.policy_messages())
    if not found:
        return 0
    print(json.dumps(found), flush=True)
    return EXIT_BLOCKED


if __name__ == "__main__":
    sys.exit(main())
