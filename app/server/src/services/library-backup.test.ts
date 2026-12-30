// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, createWriteStream, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { backupGroups, writeLibraryBackup, referencedAudioFiles, fileChangedOnly } from './library-backup.js';

let root = '';
let paths: { dbPath: string; audioDir: string; projectsDir: string; loraDir: string };

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'backup-'));
  const data = path.join(root, 'data');
  const audio = path.join(root, 'public', 'audio');
  const projects = path.join(data, 'studio-projects');
  const lora = path.join(root, 'ACE-Step-1.5', 'lora_output');
  for (const d of [data, path.join(audio, 'u1'), projects, path.join(lora, 'mon-lora', 'final'), path.join(lora, 'hub-lora'), path.join(lora, '.hub-tmp-123'), path.join(projects, 'u1')]) mkdirSync(d, { recursive: true });
  const db = new Database(path.join(data, 'acestep.db'));
  db.exec("CREATE TABLE songs (id TEXT, title TEXT, audio_url TEXT); INSERT INTO songs VALUES ('s1', 'Dans ses pas', '/audio/u1/s1.mp3');");
  db.close();
  writeFileSync(path.join(data, 'jwt-secret'), 'x'.repeat(64));
  writeFileSync(path.join(audio, 'u1', 's1.mp3'), 'mp3');
  writeFileSync(path.join(audio, 'u1', 'orphan.flac'), 'old');
  // The editor's real layout: <user>/<id>.amss (the session, samples included) + <id>.json (name, date).
  writeFileSync(path.join(projects, 'u1', 'p1.amss'), 'AMS');
  writeFileSync(path.join(projects, 'u1', 'p1.json'), '{}');
  writeFileSync(path.join(lora, 'mon-lora', 'final', 'adapter.safetensors'), 'w');
  writeFileSync(path.join(lora, 'hub-lora', 'lora_hub.json'), '{"repo":"user/x"}');
  writeFileSync(path.join(lora, 'hub-lora', 'adapter.safetensors'), 'w');
  paths = { dbPath: path.join(data, 'acestep.db'), audioDir: audio, projectsDir: projects, loraDir: lora };
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('backupGroups', () => {
  it('takes the Studio projects and the LoRAs trained here, not those of the hub (the audio goes by list)', () => {
    const names = backupGroups(paths).flatMap((g) => g.entries);
    expect(names).toEqual(['studio-projects', 'lora_output/mon-lora']);
  });
  it('takes a LoRA trained and exported here, which also has a lora_hub.json', () => {
    const dir = path.join(paths.loraDir, 'exported');
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'lora_hub.json'), JSON.stringify({ schema: 1, source: 'studio-training' }));
    expect(backupGroups(paths).flatMap((g) => g.entries)).toContain('lora_output/exported');
    rmSync(dir, { recursive: true });
  });
  it('takes the LoRAs of the bin, with their notes', () => {
    const bin = path.join(paths.loraDir, '.trash');
    mkdirSync(path.join(bin, 'id1'), { recursive: true });
    writeFileSync(path.join(bin, 'id1.json'), '{}');
    mkdirSync(path.join(bin, 'half-deleted'));
    expect(backupGroups(paths).flatMap((g) => g.entries).filter((e) => e.includes('.trash'))).toEqual(['lora_output/.trash/id1', 'lora_output/.trash/id1.json']);
    rmSync(bin, { recursive: true });
  });
  it('skips a folder that does not exist yet', () => {
    expect(backupGroups({ ...paths, projectsDir: path.join(root, 'none') }).flatMap((g) => g.entries)).not.toContain('none');
  });
});

describe('writeLibraryBackup', () => {
  it('a tar that ends a moment after its last byte is not taken for a cancelled download', async () => {
    const bin = path.join(root, 'slow-bin');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'tar'), '#!/bin/sh\nprintf archive\nexec 1>&-\nsleep 0.3\n', { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    const db = new Database(paths.dbPath);
    const out = path.join(root, 'slow.tar');
    try { await writeLibraryBackup({ ...paths, db, version: '2.0.0' }, createWriteStream(out)); } finally { db.close(); vi.unstubAllEnvs(); }
    expect(readFileSync(out, 'utf8')).toBe('archive');
  });

  // Windows has bsdtar, which reads its options otherwise: the export failed with it from 3.0 to 3.10.0. Tried here where it is installed (CI).
  const bsdtar = spawnSync('bsdtar', ['--version']).status === 0;
  it.runIf(bsdtar)('gives the same archive with the tar of Windows', async () => {
    const bin = path.join(root, 'bin');
    mkdirSync(bin);
    symlinkSync(execFileSync('sh', ['-c', 'command -v bsdtar'], { encoding: 'utf8' }).trim(), path.join(bin, 'tar'));
    const lists: string[][] = [];
    for (const PATH of [process.env.PATH!, `${bin}:${process.env.PATH}`]) {
      vi.stubEnv('PATH', PATH);
      const out = path.join(root, 'both.tar');
      const db = new Database(paths.dbPath);
      db.exec("INSERT INTO songs VALUES ('s2', 'x', '/audio/u1/s2.mp3'), ('s3', 'x', '/audio/u1/s3.mp3')");
      for (const f of ['s2', 's3']) writeFileSync(path.join(paths.audioDir, 'u1', `${f}.mp3`), 'mp3');
      await writeLibraryBackup({ ...paths, db, version: '2.0.0' }, createWriteStream(out));
      db.exec("DELETE FROM songs WHERE id != 's1'");
      db.close();
      lists.push(execFileSync('tar', ['-tf', out], { encoding: 'utf8' }).split('\n').sort());
      vi.unstubAllEnvs();
    }
    for (const f of ['s2', 's3']) rmSync(path.join(paths.audioDir, 'u1', `${f}.mp3`));
    expect(lists[1]).toEqual(lists[0]);
    expect(lists[0]).toEqual(expect.arrayContaining(['audio/u1/s1.mp3', 'audio/u1/s2.mp3', 'audio/u1/s3.mp3', 'acestep.db']));
  });

  it('writes a tar with a copy of the database, the files and a manifest, without the session key', async () => {
    const out = path.join(root, 'backup.tar');
    const db = new Database(paths.dbPath);
    await writeLibraryBackup({ ...paths, db, version: '2.0.0', now: new Date('2026-12-02T18:00:00Z') }, createWriteStream(out));
    db.close();
    const list = execFileSync('tar', ['-tf', out], { encoding: 'utf8' }).split('\n').filter(Boolean).map((n) => n.replace(/\/$/, ''));
    expect(list).toEqual(expect.arrayContaining([
      'MANIFEST.txt', 'acestep.db', 'audio/u1/s1.mp3', 'studio-projects/u1/p1.amss', 'studio-projects/u1/p1.json', 'lora_output/mon-lora/final/adapter.safetensors',
    ]));
    expect(list.some((n) => n.includes('hub-lora') || n.includes('.hub-tmp') || n.includes('jwt-secret') || n.includes('orphan'))).toBe(false);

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
    expect(manifest).toMatch(/Left out: 1 file/);
  });
});

describe('referencedAudioFiles', () => {
  it('keeps only the files the library points to: songs, covers, videos, avatars, imports', () => {
    const r = mkdtempSync(path.join(tmpdir(), 'refs-'));
    const audio = path.join(r, 'audio');
    for (const d of ['u1', 'reference-tracks/u1', 'orphans']) mkdirSync(path.join(audio, d), { recursive: true });
    for (const f of ['u1/song.mp3', 'u1/cover.jpg', 'u1/clip.mp4', 'u1/avatar.png', 'reference-tracks/u1/imp.flac', 'reference-tracks/u1/imp.jpg', 'u1/stem.wav', 'job_123_0.flac', 'orphans/old.flac'])
      writeFileSync(path.join(audio, f), 'x'.repeat(10));
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE users (avatar_url TEXT, banner_url TEXT);
      CREATE TABLE songs (audio_url TEXT, cover_url TEXT, video_url TEXT);
      CREATE TABLE playlists (cover_url TEXT);
      CREATE TABLE reference_tracks (storage_key TEXT, cover_key TEXT);
      INSERT INTO users VALUES ('/audio/u1/avatar.png', NULL);
      INSERT INTO songs VALUES ('http://localhost:3001/audio/u1/song.mp3', '/audio/u1/cover.jpg', '/audio/u1/clip.mp4');
      INSERT INTO songs VALUES ('/audio/../../etc/passwd', 'https://example.com/x.jpg', '/audio/u1/missing.mp3');
      INSERT INTO playlists VALUES (NULL);
      INSERT INTO reference_tracks VALUES ('reference-tracks/u1/imp.flac', 'reference-tracks/u1/imp.jpg');`);
    const { files, bytes, leftOut } = referencedAudioFiles(db, audio);
    db.close();
    expect(files).toEqual(['reference-tracks/u1/imp.flac', 'reference-tracks/u1/imp.jpg', 'u1/avatar.png', 'u1/clip.mp4', 'u1/cover.jpg', 'u1/song.mp3']);
    expect(bytes).toBe(60);
    expect(leftOut).toEqual({ files: 3, bytes: 30 });
    rmSync(r, { recursive: true, force: true });
  });

  it('works with a database that lacks a table or a column (an older install)', () => {
    const db = new Database(':memory:');
    db.exec("CREATE TABLE songs (audio_url TEXT); INSERT INTO songs VALUES ('/audio/a.mp3');");
    const r = mkdtempSync(path.join(tmpdir(), 'refs-'));
    mkdirSync(path.join(r, 'audio'));
    writeFileSync(path.join(r, 'audio', 'a.mp3'), 'x');
    expect(referencedAudioFiles(db, path.join(r, 'audio')).files).toEqual(['a.mp3']);
    db.close();
    rmSync(r, { recursive: true, force: true });
  });
});

describe('fileChangedOnly', () => {
  it("accepts tar's code 1 only when every message is a file that changed while it was read", () => {
    expect(fileChangedOnly('tar: audio/u1/a.flac: file changed as we read it\n')).toBe(true);
    expect(fileChangedOnly('tar: audio/u1/a.flac: file changed as we read it\ntar: audio/u1/b.flac: Cannot open: Permission denied\n')).toBe(false);
    expect(fileChangedOnly('')).toBe(false);
  });
});
