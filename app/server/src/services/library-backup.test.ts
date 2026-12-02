// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, createWriteStream, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { backupGroups, writeLibraryBackup } from './library-backup.js';

let root = '';
let paths: { dbPath: string; audioDir: string; projectsDir: string; loraDir: string };

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'backup-'));
  const data = path.join(root, 'data');
  const audio = path.join(root, 'public', 'audio');
  const projects = path.join(data, 'studio-projects');
  const lora = path.join(root, 'ACE-Step-1.5', 'lora_output');
  for (const d of [data, path.join(audio, 'u1'), projects, path.join(lora, 'mon-lora', 'final'), path.join(lora, 'hub-lora'), path.join(lora, '.hub-tmp-123')]) mkdirSync(d, { recursive: true });
  const db = new Database(path.join(data, 'acestep.db'));
  db.exec("CREATE TABLE songs (id TEXT, title TEXT); INSERT INTO songs VALUES ('s1', 'Dans ses pas');");
  db.close();
  writeFileSync(path.join(data, 'jwt-secret'), 'x'.repeat(64));
  writeFileSync(path.join(audio, 'u1', 's1.mp3'), 'mp3');
  writeFileSync(path.join(projects, 'p1.json'), '{}');
  writeFileSync(path.join(lora, 'mon-lora', 'final', 'adapter.safetensors'), 'w');
  writeFileSync(path.join(lora, 'hub-lora', 'lora_hub.json'), '{"repo":"user/x"}');
  writeFileSync(path.join(lora, 'hub-lora', 'adapter.safetensors'), 'w');
  paths = { dbPath: path.join(data, 'acestep.db'), audioDir: audio, projectsDir: projects, loraDir: lora };
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('backupGroups', () => {
  it('takes the audio, the Studio projects and the LoRAs trained here, not those of the hub', () => {
    const groups = backupGroups(paths);
    const names = groups.flatMap((g) => g.entries);
    expect(names).toEqual(['audio', 'studio-projects', 'lora_output/mon-lora']);
  });
  it('skips a folder that does not exist yet', () => {
    expect(backupGroups({ ...paths, projectsDir: path.join(root, 'none') }).flatMap((g) => g.entries)).not.toContain('none');
  });
});

describe('writeLibraryBackup', () => {
  it('writes a tar with a copy of the database, the files and a manifest, without the session key', async () => {
    const out = path.join(root, 'backup.tar');
    const db = new Database(paths.dbPath);
    await writeLibraryBackup({ ...paths, db, version: '2.0.0', now: new Date('2026-12-02T18:00:00Z') }, createWriteStream(out));
    db.close();
    const list = execFileSync('tar', ['-tf', out], { encoding: 'utf8' }).split('\n').filter(Boolean).map((n) => n.replace(/\/$/, ''));
    expect(list).toEqual(expect.arrayContaining([
      'MANIFEST.txt', 'acestep.db', 'audio/u1/s1.mp3', 'studio-projects/p1.json', 'lora_output/mon-lora/final/adapter.safetensors',
    ]));
    expect(list.some((n) => n.includes('hub-lora') || n.includes('.hub-tmp') || n.includes('jwt-secret'))).toBe(false);

    const x = path.join(root, 'x');
    mkdirSync(x);
    execFileSync('tar', ['-xf', out, '-C', x]);
    const copy = new Database(path.join(x, 'acestep.db'), { readonly: true });
    expect(copy.prepare('SELECT title FROM songs').get()).toEqual({ title: 'Dans ses pas' });
    copy.close();
    const manifest = readFileSync(path.join(x, 'MANIFEST.txt'), 'utf8');
    expect(manifest).toContain('ACE-Step Studio 2.0.0');
    expect(manifest).toContain('2026-12-02');
    expect(manifest).toContain('app/server/data/acestep.db');
  });
});
