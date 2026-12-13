#!/usr/bin/env python3
"""
patch-resampy.py

resampy (dependance de basic-pitch, conversion audio -> MIDI) importe encore
pkg_resources dans resampy/filters.py, pour un seul appel :
`pkg_resources.resource_filename(__name__, fname)`. Depuis setuptools 82,
pkg_resources n'est plus fourni, et l'environnement du moteur a setuptools 84 :
l'import de basic-pitch echouait. Meme correctif chirurgical que
patch-pytorch-wavelets.py : l'appel est remplace par son equivalent
importlib.resources (Python 3.9+), sans toucher a la version de setuptools.

basic-pitch importe resampy au chargement mais ne s'en sert que pour
« sonifier » des notes, ce que le Studio ne fait jamais.

Idempotent. Localise le fichier SANS importer resampy (c'est cet import qui
echoue). Une version de resampy ou ces deux lignes ont change est laissee
telle quelle, avec un message : code de sortie 1.

Usage :
    .venv/bin/python patch-resampy.py            (Linux)
    .venv\\Scripts\\python.exe patch-resampy.py   (Windows)
"""

import importlib.util
import os
import sys
from pathlib import Path

OLD_IMPORT = "import pkg_resources\n"
NEW_IMPORT = "import importlib.resources\n"
OLD_CALL = "np.load(pkg_resources.resource_filename(__name__, fname))"
NEW_CALL = "np.load(importlib.resources.files(__package__).joinpath(fname))"


def main() -> int:
    spec = importlib.util.find_spec("resampy")
    if spec is None or not spec.submodule_search_locations:
        print("  resampy absent : rien a corriger.")
        return 0
    filters = Path(list(spec.submodule_search_locations)[0]) / "filters.py"
    if not filters.exists():
        print(f"  ATTENTION : {filters} introuvable, structure inattendue : correctif ignore.")
        return 1

    text = filters.read_text(encoding="utf-8")
    if "pkg_resources" not in text:
        print("  [OK] resampy deja corrige.")
        return 0
    if text.count(OLD_IMPORT) != 1 or text.count(OLD_CALL) != 1 or text.count("pkg_resources") != 2:
        print(f"  ATTENTION : {filters} ne ressemble pas a resampy 0.4.2 : correctif ignore.")
        print("  La conversion MIDI echouera si pkg_resources manque (voir TROUBLESHOOTING.md).")
        return 1

    # Nouveau fichier puis remplacement : uv installe les fichiers en liens physiques vers son cache, qu'une
    # ecriture sur place modifierait aussi.
    tmp = filters.with_name(filters.name + ".patch-tmp")
    tmp.write_text(text.replace(OLD_IMPORT, NEW_IMPORT, 1).replace(OLD_CALL, NEW_CALL, 1), encoding="utf-8")
    os.replace(tmp, filters)
    print("  [OK] resampy corrige (pkg_resources remplace par importlib.resources).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
