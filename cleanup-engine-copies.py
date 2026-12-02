#!/usr/bin/env python3
"""Deletes the engine's temporary copies left at the root of the audio folder.

Until 2026-12-02 every generation left a copy of its audio there (job_<time>_<random>_<n>.flac/.mp3), next to the song the
Studio stores under the user's folder: a second copy of each song and of each rejected variation. Nothing reads them.

Only files that are ALL of these are deleted:
  - directly in app/server/public/audio (not in a sub-folder),
  - named job_<digits>_<letters/digits>_<digits>.<audio extension> (or …_mix_<digits>… for the mixes of Lego / Complete),
  - pointed to by nothing in the database (a song whose storage failed keeps its copy as its audio),
  - older than one hour (a generation in progress is never touched).
The list and the total are shown first; nothing is deleted without "oui" (or --yes).

Run from the Studio folder:  python3 cleanup-engine-copies.py
"""
import os
import re
import sqlite3
import sys
import time

ROOT = os.path.dirname(os.path.abspath(__file__))
AUDIO = os.path.join(ROOT, 'app', 'server', 'public', 'audio')
DB = os.path.join(ROOT, 'app', 'server', 'data', 'acestep.db')
ENGINE_COPY = re.compile(r'^job_\d+_[a-z0-9]+_(?:mix_)?\d+\.(flac|mp3|wav|ogg|opus|m4a|aac)$', re.I)
COLUMNS = [('users', ['avatar_url', 'banner_url']), ('songs', ['audio_url', 'cover_url', 'video_url']),
           ('playlists', ['cover_url']), ('reference_tracks', ['storage_key', 'cover_key'])]
MIN_AGE_S = 3600


def referenced_names():
    """Base names of the root files the database points to."""
    names = set()
    con = sqlite3.connect(f'file:{DB}?mode=ro', uri=True)
    for table, cols in COLUMNS:
        for col in cols:
            try:
                rows = con.execute(f"SELECT {col} FROM {table} WHERE {col} IS NOT NULL AND {col} != ''").fetchall()
            except sqlite3.Error:
                continue
            for (v,) in rows:
                m = re.search(r'(?:^|/)(job_[^/?#]+)$', str(v).split('?')[0].split('#')[0])
                if m:
                    names.add(m.group(1))
    con.close()
    return names


def main():
    if not os.path.isdir(AUDIO) or not os.path.isfile(DB):
        sys.exit('Lance ce script depuis le dossier du Studio (ACE-Step-Studio-master).')
    keep = referenced_names()
    now = time.time()
    victims = []
    for name in sorted(os.listdir(AUDIO)):
        full = os.path.join(AUDIO, name)
        if not os.path.isfile(full) or not ENGINE_COPY.match(name) or name in keep:
            continue
        st = os.stat(full)
        if now - st.st_mtime < MIN_AGE_S:
            continue
        victims.append((full, st.st_size))

    total = sum(size for _, size in victims)
    print(f"Copies temporaires du moteur : {len(victims)} fichiers, {total / 1024**3:.1f} Go")
    if keep:
        print(f"({len(keep)} copie(s) gardee(s) : une chanson les utilise comme audio)")
    if not victims:
        return
    for full, size in victims[:5]:
        print(f"  {os.path.basename(full)}  {size / 1024**2:.0f} Mo")
    if len(victims) > 5:
        print(f"  … et {len(victims) - 5} autres")

    if '--yes' not in sys.argv:
        answer = input(f"Supprimer ces {len(victims)} fichiers ({total / 1024**3:.1f} Go) ? Tape oui pour confirmer : ")
        if answer.strip().lower() != 'oui':
            print('Rien n\'a ete supprime.')
            return
    freed = 0
    for full, size in victims:
        try:
            os.remove(full)
            freed += size
        except OSError as err:
            print(f"  non supprime : {os.path.basename(full)} ({err})")
    print(f"ok : {freed / 1024**3:.1f} Go liberes")


if __name__ == '__main__':
    main()
