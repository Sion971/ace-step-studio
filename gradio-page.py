#!/usr/bin/env python3
"""Installe ce qu'il faut a la page Gradio du moteur (run.sh / run.bat --gradio-only), au premier lancement.

Usage : python gradio-page.py     (avec le Python du Studio, .venv)

Le Studio ne se sert pas de Gradio : les installateurs le laissent de cote. Les paquets de page-requirements.txt vont dans
page-packages/, a cote du .venv et sans le toucher ; le lanceur met ce dossier en tete de PYTHONPATH pour la page seule.
Sortie : 0 si la page peut etre lancee, 1 sinon. Messages en ASCII (console Windows).
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def find_uv():
    """uv, l'installateur de paquets du Studio : dans le PATH, ou la ou son installateur le met."""
    name = "uv.exe" if os.name == "nt" else "uv"
    return shutil.which("uv") or next(
        (str(p) for p in (Path.home() / ".local/bin" / name, Path.home() / ".cargo/bin" / name) if p.is_file()), None)


def prepare(ask=input):
    wanted = (ROOT / "page-requirements.txt").read_text(encoding="utf-8")
    target, partial = ROOT / "page-packages", ROOT / "page-packages.part"
    stamp = target / "page-requirements.txt"  # la liste installee : une autre version de la liste fait reinstaller
    if stamp.is_file() and stamp.read_text(encoding="utf-8") == wanted:
        return 0
    print("La page du moteur a besoin de Gradio, que le Studio n'utilise pas : 110 Mo sur le disque, une seule fois.")
    if ask("L'installer maintenant dans page-packages ? [O/n] ").strip().lower() not in ("", "o", "oui", "y", "yes"):
        print("Rien n'a ete installe.")
        return 1
    uv = find_uv()
    if uv is None:
        print("ERREUR : uv est introuvable. Relancez install.sh ou install.bat, qui l'installe.")
        return 1
    shutil.rmtree(partial, ignore_errors=True)
    done = subprocess.run([uv, "pip", "install", "--python", sys.executable, "--no-deps", "--target", str(partial),
                           "-r", str(ROOT / "page-requirements.txt")])
    if done.returncode:
        shutil.rmtree(partial, ignore_errors=True)
        print("ERREUR : l'installation a echoue (voir plus haut). Le Studio lui-meme n'est pas touche.")
        return 1
    (partial / stamp.name).write_text(wanted, encoding="utf-8")
    shutil.rmtree(target, ignore_errors=True)
    partial.rename(target)
    return 0


if __name__ == "__main__":
    # Sans clavier (raccourci, service) : --gradio-only a deja ete demande, on installe.
    sys.exit(prepare(input if sys.stdin and sys.stdin.isatty() else lambda _: ""))
