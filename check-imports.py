#!/usr/bin/env python3
"""Controle d'import des modules natifs d'un environnement (utilise par install.bat sous Windows).

Usage : python check-imports.py <main|basicpitch|demucs|audiotools>

Sous Windows, Smart App Control peut refuser temporairement le chargement d'un fichier natif
non signe (TROUBLESHOOTING.md, section 46). Ce script tente d'importer les modules qui en
dependent, les affiche tous (pas seulement le premier refuse) et sort avec le code 1 si l'un
d'eux echoue, pour que l'installateur reessaie plus tard. Messages en ASCII.
"""
import importlib
import sys

# (module, optionnel). Un module optionnel absent (ModuleNotFoundError) est ignore.
MODULES = {
    "main": [
        ("torch", False), ("torchaudio", False), ("regex", False), ("numba", False),
        ("soundfile", False), ("safetensors", False), ("tokenizers", False),
        ("transformers", False), ("peft", False), ("lightning", False),
        ("scipy", False), ("diffusers", False), ("gradio", False), ("flash_attn", True),
    ],
    # Outils audio du moteur (audio-tools-requirements.txt) : Demucs et basic-pitch, avec leurs fichiers natifs.
    # Leur installation est facultative : seul un refus de Smart App Control fait attendre (voir TOLERANT).
    "tools": [
        ("lameenc", False), ("sphn", False), ("demucs.api", False),
        ("onnxruntime", False), ("sklearn", False), ("soxr", False), ("resampy", False),
        ("basic_pitch.inference", False),
    ],
    # Anciens environnements (.venv-basicpitch, .venv-demucs), tant qu'ils existent (mise a jour sans reinstallation).
    "basicpitch": [
        ("numpy", False), ("scipy", False), ("numba", False), ("resampy", False),
        ("onnxruntime", False), ("basic_pitch.inference", False),
    ],
    "demucs": [
        ("torch", False), ("numpy", False), ("sphn", False), ("lameenc", False),
        ("demucs.api", False),
    ],
    # Environnement des outils audio (.venv-demucs, Python 3.12) : Demucs et basic-pitch sans TensorFlow.
    # Le groupe "demucs" ci-dessus reste pour un ancien .venv-demucs, tant que .venv-basicpitch existe.
    "audiotools": [
        ("torch", False), ("numpy", False), ("sphn", False), ("lameenc", False), ("demucs.api", False),
        ("scipy", False), ("numba", False), ("resampy", False), ("soundfile", False), ("soxr", False),
        ("onnxruntime", False), ("basic_pitch.inference", False),
    ],
    # Auto-test (Linux) : ne depend d'aucun paquet tiers.
    "selftest": [("json", False), ("os", False), ("not_installed_optional", True)],
}


# Groupes dont un module absent ou casse (paquet non installe, correctif resampy non applique...) est seulement
# signale : seul un refus de Smart App Control compte comme un echec, qui fait reessayer install.bat et run.bat.
# Sinon, une installation facultative ratee ferait attendre 20 minutes a chaque lancement.
TOLERANT = {"tools"}


def is_smart_app_control(text):
    low = text.lower()
    return "4551" in low or ("application" in low and ("contr" in low or "control" in low))


def explain(err):
    """Message de l'exception ET de sa cause (ex. numba : "failed to import" cache le vrai message
    "DLL load failed ... strategie de controle d'application")."""
    parts, e = [], err
    while e is not None and len(parts) < 4:
        lines = str(e).strip().splitlines()
        parts.append(lines[-1] if lines else type(e).__name__)
        e = e.__cause__ or e.__context__
    return " | ".join(parts)


def main(argv):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")
    if len(argv) != 2 or argv[1] not in MODULES:
        print("Usage : check-imports.py <main|tools|basicpitch|demucs|audiotools>")
        return 2
    name = argv[1]
    bad = []
    for module, optional in MODULES[name]:
        try:
            importlib.import_module(module)
        except ModuleNotFoundError as e:
            # "demucs.api" absent : l'exception nomme "demucs".
            if optional and e.name and (module == e.name or module.startswith(e.name + ".")):
                continue
            bad.append((module, e))
        except BaseException as e:  # ImportError, OSError ("DLL load failed"), etc.
            bad.append((module, e))
    if name in TOLERANT:
        unavailable = [(m, e) for m, e in bad if not is_smart_app_control(explain(e))]
        for module, err in unavailable:
            print(f"  [{name}] indisponible : {module} - {type(err).__name__}: {explain(err)[:200]}")
        bad = [(m, e) for m, e in bad if is_smart_app_control(explain(e))]
        if not bad:
            if not unavailable:
                print(f"  [{name}] tous les modules se chargent.")
            return 0
    if not bad:
        print(f"  [{name}] tous les modules se chargent.")
        return 0
    for module, err in bad:
        text = explain(err)
        tag = "Smart App Control" if is_smart_app_control(text) else "autre erreur"
        print(f"  [{name}] REFUSE ({tag}) : {module} - {type(err).__name__}: {text[:260]}")
    return 1

if __name__ == "__main__":
    sys.exit(main(sys.argv))
