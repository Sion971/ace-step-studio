#!/usr/bin/env python3
"""Checks an archive made by "Export my library" (Settings -> Backup), without restoring anything.

A backup that was never read back is not known to be good. This script reads the whole .tar and says whether a restore would
give back the library:
  - the archive is complete (not cut short by a stopped download) and every file in it can be read to the end;
  - the database copy opens and passes SQLite's integrity check (songs, playlists, accounts counted);
  - every file the database points to (songs, covers, videos, avatars, imports) is in the archive;
  - every Studio project is a real editor session, and every trained LoRA holds its weights.
Nothing is written outside a temporary folder, removed at the end; the Studio may keep running.

Usage, from the Studio folder:  python3 verify-library-export.py ~/Téléchargements/ace-step-library-2026-12-02.tar
"""
import os
import posixpath
import re
import sqlite3
import sys
import tarfile
import tempfile
from urllib.parse import unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
LIVE_AUDIO = os.path.join(ROOT, 'app', 'server', 'public', 'audio')
# Same list as FILE_COLUMNS in app/server/src/services/library-backup.ts.
COLUMNS = [('users', ['avatar_url', 'banner_url']), ('songs', ['audio_url', 'cover_url', 'video_url']),
           ('playlists', ['cover_url']), ('reference_tracks', ['storage_key', 'cover_key'])]
CHUNK = 4 * 1024 * 1024


def audio_file_of(value):
    """The path inside the audio folder that a stored value points to ("/audio/x", "http://host/audio/x", "x"), or None.
    Same rules as audioFileOf in library-backup.ts, without looking at the disk."""
    if not isinstance(value, str) or not value.strip():
        return None
    v = value.strip()
    if re.match(r'^https?://', v, re.I):
        v = urlparse(v).path
        if not v.startswith('/audio/'):
            return None
    v = re.split(r'[?#]', v)[0]
    if v.startswith('/audio/'):
        v = v[len('/audio/'):]
    elif v.startswith('/'):
        return None
    rel = posixpath.normpath(unquote(v))
    if rel in ('', '.') or rel.startswith('..'):
        return None
    return rel


def gb(n):
    return f"{n / 1024**3:.1f} Go" if n >= 1024**3 else f"{n / 1024**2:.0f} Mo"


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('-')]
    if len(args) != 1 or not os.path.isfile(args[0]):
        sys.exit('Usage : python3 verify-library-export.py <archive .tar de « Exporter ma bibliotheque »>')
    path = args[0]
    size = os.path.getsize(path)
    problems = []
    warnings = []

    # 1. Read every member to its end: a cut archive or an unreadable block shows here.
    print(f"Lecture de {os.path.basename(path)} ({gb(size)})…")
    members = {}
    read = 0
    next_report = 1024**3
    with tempfile.TemporaryDirectory(prefix='verify-export-') as tmp:
        db_copy = None
        projects = {}
        try:
            with tarfile.open(path, 'r:') as tar:
                for m in tar:
                    name = m.name.rstrip('/')
                    if m.isdir():
                        continue
                    if not m.isfile():
                        warnings.append(f"entree inattendue (ni fichier ni dossier) : {name}")
                        continue
                    if m.offset_data + m.size > size:
                        problems.append(f"archive coupee : {name} s'arrete apres la fin du fichier (telechargement interrompu ?)")
                        break
                    members[name] = m.size
                    f = tar.extractfile(m)
                    out = None
                    if name == 'acestep.db':
                        db_copy = os.path.join(tmp, 'acestep.db')
                        out = open(db_copy, 'wb')
                    head = b''
                    got = 0
                    while True:
                        block = f.read(CHUNK)
                        if not block:
                            break
                        if got == 0:
                            head = block[:4]
                        got += len(block)
                        if out:
                            out.write(block)
                    if out:
                        out.close()
                    if got != m.size:
                        problems.append(f"{name} : {got} octets lus sur {m.size}")
                    if name.startswith('studio-projects/') and name.endswith('.amss'):
                        projects[name] = head
                    read += got
                    if read >= next_report:
                        print(f"  {gb(read)} lus")
                        next_report += 1024**3
        except (tarfile.TarError, OSError, EOFError) as e:
            problems.append(f"l'archive ne se lit pas jusqu'au bout : {e}")

        print(f"  {len(members)} fichiers, {gb(read)} lus sans erreur" if not problems else "  lecture interrompue")

        # 2. The manifest and the database.
        if 'MANIFEST.txt' not in members:
            problems.append("MANIFEST.txt absent : ce n'est pas une archive d'« Exporter ma bibliotheque », ou elle est coupee")
        counts = {}
        referenced = {}
        if db_copy is None:
            problems.append('acestep.db absent de l\'archive')
        else:
            try:
                con = sqlite3.connect(f'file:{db_copy}?mode=ro', uri=True)
                check = con.execute('PRAGMA integrity_check').fetchone()[0]
                if check != 'ok':
                    problems.append(f"base de donnees abimee (integrity_check : {check})")
                for table in ('songs', 'playlists', 'users', 'reference_tracks'):
                    try:
                        counts[table] = con.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0]
                    except sqlite3.Error:
                        pass
                for table, cols in COLUMNS:
                    for col in cols:
                        try:
                            rows = con.execute(f"SELECT {col} FROM {table} WHERE {col} IS NOT NULL AND {col} != ''").fetchall()
                        except sqlite3.Error:
                            continue
                        for (v,) in rows:
                            rel = audio_file_of(v)
                            if rel:
                                referenced.setdefault(rel, f'{table}.{col}')
                con.close()
            except sqlite3.Error as e:
                problems.append(f"la base de donnees ne s'ouvre pas : {e}")

        # 3. Every file the database points to.
        missing = [rel for rel in sorted(referenced) if f'audio/{rel}' not in members]
        # Run from the Studio folder, a file absent there too was lost before the export; run elsewhere, it cannot be told apart.
        live = os.path.isdir(LIVE_AUDIO)
        lost_before = [rel for rel in missing if live and not os.path.isfile(os.path.join(LIVE_AUDIO, rel))]
        missing_now = [rel for rel in missing if rel not in lost_before]
        for rel in missing_now[:10]:
            where = 'mais present dans le Studio' if live else '(lance le script depuis le dossier du Studio pour savoir s\'il existe encore)'
            problems.append(f"absent de l'archive {where} : audio/{rel} ({referenced[rel]})")
        if len(missing_now) > 10:
            problems.append(f"… et {len(missing_now) - 10} autres fichiers absents de l'archive")
        if lost_before:
            warnings.append(f"{len(lost_before)} fichier(s) cite(s) par la base mais absent(s) du Studio aussi : deja perdus avant "
                            f"l'export, pas la faute de l'archive (ex. audio/{lost_before[0]})")
        empty = [n for n, s in members.items() if n.startswith('audio/') and s == 0]
        if empty:
            warnings.append(f"{len(empty)} fichier(s) audio vide(s) (0 octet), ex. {empty[0]}")

        # 4. Studio projects and trained LoRAs.
        bad_projects = [n for n, head in projects.items() if head[1:4] != b'AMS']
        empty_projects = [n for n in bad_projects if members[n] == 0]
        if empty_projects:
            warnings.append(f"{len(empty_projects)} projet(s) Studio vide(s) (0 octet) : deja vides dans le Studio, ex. {empty_projects[0]}")
        for n in [n for n in bad_projects if n not in empty_projects][:5]:
            problems.append(f"projet Studio illisible (ce n'est pas une session de l'editeur) : {n}")
        loras = {}
        for n in members:
            parts = n.split('/')
            if parts[0] == 'lora_output' and len(parts) > 2 and parts[1] != '.trash':
                loras.setdefault(parts[1], []).append(n)
        for name, files in sorted(loras.items()):
            if not any(f.endswith('.safetensors') or f.endswith('.pt') for f in files):
                warnings.append(f"LoRA « {name} » sans fichier de poids (.safetensors) : entrainement jamais termine ?")

    # Report.
    print()
    audio_n = sum(1 for n in members if n.startswith('audio/'))
    audio_b = sum(s for n, s in members.items() if n.startswith('audio/'))
    print("Contenu :")
    if counts:
        print('  base : ' + ', '.join(f"{v} {k}" for k, v in counts.items()))
    print(f"  audio : {audio_n} fichiers ({gb(audio_b)}), {len(referenced)} cites par la base")
    print(f"  projets Studio : {len(projects)}")
    print(f"  LoRA entraines : {len(loras)}" + (f" ({', '.join(sorted(loras))})" if loras else ''))
    for w in warnings:
        print(f"Attention : {w}")
    if problems:
        print()
        for p in problems:
            print(f"PROBLEME : {p}")
        print("\nCette archive ne rendrait PAS toute la bibliotheque.")
        sys.exit(1)
    print("\nok : l'archive est complete ; une restauration rendrait la bibliotheque (voir MANIFEST.txt pour la marche a suivre).")


if __name__ == '__main__':
    main()
