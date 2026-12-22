#!/usr/bin/env python3
"""Mesure le tempo de chansons, comme le fait le Studio a l'analyse et a l'etiquetage (ACE-Step-1.5/acestep/audio_tempo.py).

   .venv/bin/python measure-tempo.py chanson.mp3 un-dossier/ ...
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "ACE-Step-1.5"))
AUDIO = {".mp3", ".flac", ".wav", ".ogg", ".opus", ".m4a"}


def main() -> None:
    from loguru import logger

    logger.remove()
    from acestep.audio_tempo import measure_file

    files = []
    for given in map(Path, sys.argv[1:]):
        files += sorted(f for f in given.iterdir() if f.suffix.lower() in AUDIO) if given.is_dir() else [given]
    if not files:
        sys.exit(__doc__)
    for file in files:
        found = measure_file(str(file))
        print(f"{file.name}: " + (f"{found.bpm:.1f} BPM (moitie {found.bpm / 2:.0f}, double {found.bpm * 2:.0f}), regularite {found.regularity:.2f}"
                                 if found else "pas de battement regulier trouve"))


if __name__ == "__main__":
    main()
