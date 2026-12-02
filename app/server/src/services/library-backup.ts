// services/library-backup.ts
//
// "Export my library" (Settings): one .tar with what months of work rest on.
//   acestep.db          a consistent copy of the database (songs, playlists, workspaces, styles…), made by SQLite's backup
//   audio/              the songs, covers, imports and avatars (app/server/public/audio)
//   studio-projects/    the projects of the Studio editor
//   lora_output/<name>  the LoRAs trained here; those installed from the hub are left out (they download again)
//   MANIFEST.txt        what is inside and where each part goes back
// The session key (data/jwt-secret) stays out: a restored install makes its own, and the page logs in again by itself.
//
// The archive is written by the system's tar (GNU tar on Linux, bsdtar on Windows 10 and later), streamed as it is made:
// several GB of audio never sit in memory. Only portable options are used (-c, -f -, -C).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Writable } from 'node:stream';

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

/** The parts of the library on disk, without what does not exist yet and without the hub's LoRAs. */
export function backupGroups(p: BackupPaths): BackupGroup[] {
  const groups: BackupGroup[] = [];
  if (isDir(p.audioDir)) groups.push({ cwd: path.dirname(p.audioDir), entries: [path.basename(p.audioDir)] });
  if (isDir(p.projectsDir)) groups.push({ cwd: path.dirname(p.projectsDir), entries: [path.basename(p.projectsDir)] });
  if (isDir(p.loraDir)) {
    const trained = readdirSync(p.loraDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !existsSync(path.join(p.loraDir, d.name, 'lora_hub.json')))
      .map((d) => `${path.basename(p.loraDir)}/${d.name}`)
      .sort();
    if (trained.length) groups.push({ cwd: path.dirname(p.loraDir), entries: trained });
  }
  return groups;
}

function manifest(version: string, now: Date, groups: BackupGroup[]): string {
  const parts = groups.flatMap((g) => g.entries);
  return [
    `ACE-Step Studio ${version} — library backup`,
    `Made: ${now.toISOString()}`,
    '',
    'Contents:',
    '  acestep.db',
    ...parts.map((e) => `  ${e}/`),
    '',
    'To restore: stop the Studio, then copy each part back into the Studio folder:',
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
  db: { backup(destination: string): Promise<unknown> };
  version: string;
  now?: Date;
}

/** Streams the archive into `out`. Resolves when tar has finished, rejects if it fails. Cleans its temporary folder. */
export async function writeLibraryBackup(opts: BackupOptions, out: Writable): Promise<void> {
  const tmp = mkdtempSync(path.join(tmpdir(), 'studio-backup-'));
  try {
    await opts.db.backup(path.join(tmp, 'acestep.db'));
    const groups = backupGroups(opts);
    writeFileSync(path.join(tmp, 'MANIFEST.txt'), manifest(opts.version, opts.now ?? new Date(), groups));

    const args = ['-cf', '-', '-C', tmp, 'MANIFEST.txt', 'acestep.db'];
    for (const g of groups) args.push('-C', g.cwd, ...g.entries);

    await new Promise<void>((resolve, reject) => {
      const tar = spawn('tar', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let stderr = '';
      tar.stderr.on('data', (d) => { stderr += String(d); });
      tar.on('error', reject);
      // The reader went away (download cancelled): stop tar.
      out.on('close', () => { if (tar.exitCode === null) tar.kill(); });
      tar.stdout.pipe(out);
      tar.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`tar exited with ${code}: ${stderr.trim().slice(0, 500)}`));
      });
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
