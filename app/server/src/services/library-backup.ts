// services/library-backup.ts
//
// "Export my library" (Settings): one .tar with what months of work rest on.
//   acestep.db          a consistent copy of the database (songs, playlists, workspaces, styles…), made by SQLite's backup
//   audio/…             the files the library points to: songs, covers, videos, avatars, imports. The audio folder also gathers
//                       files nothing points to any more (outputs of the engine that were never kept, songs deleted long ago);
//                       they are left out, and counted in the manifest.
//   studio-projects/    the projects of the Studio editor, whole (<user>/<id>.amss + .json). An .amss carries the samples of
//                       its clips itself: a project points to no file of the audio folder, so it needs nothing from there.
//   lora_output/<name>  the LoRAs trained here, those of the bin too (.trash); those installed from the hub are left out (they download again)
//   MANIFEST.txt        what is inside and where each part goes back
// The session key (data/jwt-secret) stays out: a restored install makes its own, and the page logs in again by itself.
//
// The archive is written by the system's tar (GNU tar on Linux, bsdtar on Windows 10 and later), streamed as it is made:
// several GB of audio never sit in memory. Only portable options are used (-c, -f -, -C).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TRAINED_LORA_SOURCE } from './training-info.js';
import type { Writable } from 'node:stream';
import { finished } from 'node:stream/promises';

export interface BackupPaths {
  dbPath: string;
  audioDir: string;
  projectsDir: string;
  loraDir: string;
}

/** A folder for tar's -C and the names to take from it. */
export interface BackupGroup {
  cwd: string;
  entries: string[];
}

const isDir = (p: string) => {
  try { return statSync(p).isDirectory(); } catch { return false; }
};

/** Installed from the catalog, which has it still. A LoRA trained here has a lora_hub.json too, once exported to the menu. */
export function isFromHub(dir: string): boolean {
  const file = path.join(dir, 'lora_hub.json');
  if (!existsSync(file)) return false;
  try {
    const { source, repo } = JSON.parse(readFileSync(file, 'utf8'));
    return source !== TRAINED_LORA_SOURCE && typeof repo === 'string' && repo !== '';
  } catch { return false; }
}

/** The folders kept whole (Studio projects, trained LoRAs), without what does not exist yet and without the hub's LoRAs. */
export function backupGroups(p: BackupPaths): BackupGroup[] {
  const groups: BackupGroup[] = [];
  if (isDir(p.projectsDir)) groups.push({ cwd: path.dirname(p.projectsDir), entries: [path.basename(p.projectsDir)] });
  if (isDir(p.loraDir)) {
    const trained = readdirSync(p.loraDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !isFromHub(path.join(p.loraDir, d.name)))
      .map((d) => `${path.basename(p.loraDir)}/${d.name}`)
      .sort();
    // Those of the bin (lora-trash.ts), each with its note.
    const bin = path.join(p.loraDir, '.trash');
    const names = new Set(isDir(bin) ? readdirSync(bin) : []);
    for (const id of [...names].filter((name) => names.has(`${name}.json`)).sort()) trained.push(...[id, `${id}.json`].map((name) => `${path.basename(p.loraDir)}/.trash/${name}`));
    if (trained.length) groups.push({ cwd: path.dirname(p.loraDir), entries: trained });
  }
  return groups;
}


/** Where the database keeps paths of files in the audio folder (an older install may lack some: they are skipped). */
const FILE_COLUMNS: Array<[table: string, columns: string[]]> = [
  ['users', ['avatar_url', 'banner_url']],
  ['songs', ['audio_url', 'cover_url', 'video_url']],
  ['playlists', ['cover_url']],
  ['reference_tracks', ['storage_key', 'cover_key']],
];

interface ReadableDb {
  prepare(sql: string): { all(): unknown[] };
}

/** The file inside `audioDir` that a stored value points to ("/audio/x", "http://host/audio/x", "x"), or null. */
export function audioFileOf(value: unknown, audioDir: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  let v = value.trim();
  if (/^https?:\/\//i.test(v)) {
    try { v = new URL(v).pathname; } catch { return null; }
    if (!v.startsWith('/audio/')) return null;
  }
  v = v.split(/[?#]/)[0];
  if (v.startsWith('/audio/')) v = v.slice('/audio/'.length);
  else if (v.startsWith('/')) return null;
  let rel: string;
  try { rel = decodeURIComponent(v); } catch { rel = v; }
  const full = path.resolve(audioDir, rel);
  if (!full.startsWith(path.resolve(audioDir) + path.sep)) return null;
  try { return statSync(full).isFile() ? path.relative(audioDir, full).split(path.sep).join('/') : null; } catch { return null; }
}

function walk(dir: string, out: Array<{ rel: string; size: number }>, base = dir): void {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out, base);
    else if (e.isFile()) {
      try { out.push({ rel: path.relative(base, full).split(path.sep).join('/'), size: statSync(full).size }); } catch { /* gone */ }
    }
  }
}

/**
 * The files of the audio folder that the library points to (database columns above), with their total size, and what the
 * folder holds besides them.
 */
export function referencedAudioFiles(db: ReadableDb, audioDir: string): {
  files: string[]; bytes: number; leftOut: { files: number; bytes: number };
} {
  const found = new Set<string>();
  for (const [table, columns] of FILE_COLUMNS) {
    for (const column of columns) {
      let rows: unknown[] = [];
      try { rows = db.prepare(`SELECT ${column} AS v FROM ${table} WHERE ${column} IS NOT NULL AND ${column} != ''`).all(); } catch { continue; }
      for (const row of rows) {
        const rel = audioFileOf((row as { v?: unknown }).v, audioDir);
        if (rel) found.add(rel);
      }
    }
  }
  const all: Array<{ rel: string; size: number }> = [];
  walk(audioDir, all);
  let bytes = 0;
  const leftOut = { files: 0, bytes: 0 };
  for (const f of all) {
    if (found.has(f.rel)) bytes += f.size;
    else { leftOut.files += 1; leftOut.bytes += f.size; }
  }
  return { files: [...found].sort(), bytes, leftOut };
}

/** True when every message of tar says a file changed while it was read (GNU tar, exit code 1), nothing worse. */
export function fileChangedOnly(stderr: string): boolean {
  const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.length > 0 && lines.every((l) => /file changed as we read it$/.test(l));
}

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(n >= 1024 ** 3 ? 1 : 2)} GB`;

function manifest(version: string, now: Date, groups: BackupGroup[], audio: ReturnType<typeof referencedAudioFiles>): string {
  const parts = groups.flatMap((g) => g.entries);
  return [
    `ACE-Step Studio ${version} — library backup`,
    `Made: ${now.toISOString()}`,
    '',
    'Contents:',
    '  acestep.db',
    `  audio/ (${audio.files.length} files, ${gb(audio.bytes)}: the ones the library points to)`,
    ...parts.filter((e) => !e.includes('/.trash/')).map((e) => `  ${e}/`),
    ...(parts.some((e) => e.includes('/.trash/')) ? ['  lora_output/.trash/ (the LoRAs of the bin)'] : []),
    '',
    `Left out: ${audio.leftOut.files} file${audio.leftOut.files === 1 ? '' : 's'} (${gb(audio.leftOut.bytes)}) of the audio folder that no song, cover,`,
    '  video, avatar or import points to. They stay in app/server/public/audio.',
    '',
    'To check this archive without restoring anything, from the Studio folder:',
    '  python3 verify-library-export.py <this .tar>',
    '',
    'To restore: Settings > Backup > Restore a backup. Or by hand: stop the Studio, then copy each part back into the Studio folder:',
    '  acestep.db          -> app/server/data/acestep.db',
    '  audio/              -> app/server/public/audio/',
    '  studio-projects/    -> app/server/data/studio-projects/',
    '  lora_output/<name>/ -> ACE-Step-1.5/lora_output/<name>/',
    'then start the Studio again. The page signs in again by itself.',
    '',
  ].join('\n');
}

export interface BackupOptions extends BackupPaths {
  /** The open database (better-sqlite3): copied with its online backup, so the copy is consistent while the Studio runs. */
  db: ReadableDb & { backup(destination: string): Promise<unknown> };
  version: string;
  now?: Date;
}

/** Streams the archive into `out`. Resolves when tar has finished, rejects if it fails. Cleans its temporary folder. */
export async function writeLibraryBackup(opts: BackupOptions, out: Writable): Promise<void> {
  const tmp = mkdtempSync(path.join(tmpdir(), 'studio-backup-'));
  try {
    await opts.db.backup(path.join(tmp, 'acestep.db'));
    const groups = backupGroups(opts);
    const audio = referencedAudioFiles(opts.db, opts.audioDir);
    console.log(`[backup] ${audio.files.length} audio files (${gb(audio.bytes)}) in the archive; ${audio.leftOut.files} (${gb(audio.leftOut.bytes)}) nothing points to, left out`);
    writeFileSync(path.join(tmp, 'MANIFEST.txt'), manifest(opts.version, opts.now ?? new Date(), groups, audio));

    const args = ['-cf', '-', '-C', tmp, 'MANIFEST.txt', 'acestep.db'];
    if (audio.files.length) {
      // The list goes through a file (-T), not the command line: thousands of names would pass its length limit.
      const base = path.basename(opts.audioDir);
      writeFileSync(path.join(tmp, 'audio-files.txt'), audio.files.map((f) => `${base}/${f}`).join('\n') + '\n');
      args.push('-C', path.dirname(opts.audioDir), '-T', path.join(tmp, 'audio-files.txt'));
    }
    for (const g of groups) args.push('-C', g.cwd, ...g.entries);

    await new Promise<void>((resolve, reject) => {
      // LC_ALL=C: tar's messages in English whatever the system's language, so the one below can be recognised.
      const tar = spawn('tar', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, LC_ALL: 'C' } });
      let stderr = '';
      tar.stderr.on('data', (d) => { stderr += String(d); });
      tar.on('error', reject);
      // The reader went away (download cancelled, or the browser gave up): stop tar.
      let cancelled = false;
      out.on('close', () => { if (tar.exitCode === null) { cancelled = true; tar.kill(); } });
      tar.stdout.pipe(out);
      tar.on('close', (code) => {
        if (code === 0) resolve();
        // GNU tar ends with 1 when a file changed while it read it (a song being written): the archive is complete all the same.
        else if (code === 1 && !cancelled && fileChangedOnly(stderr)) {
          console.warn(`[backup] a file changed while it was read; the archive is complete: ${stderr.trim().slice(0, 300)}`);
          resolve();
        }
        else if (cancelled) reject(Object.assign(new Error('the download was stopped before the end'), { code: 'BACKUP_CANCELLED' }));
        else reject(new Error(`tar exited with ${code}: ${stderr.trim().slice(0, 500)}`));
      });
    });
    // tar is done; wait until the last bytes are written out too (a file, or the HTTP response).
    await finished(out);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
