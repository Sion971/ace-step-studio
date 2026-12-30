// @vitest-environment node
// The bin of songs, with the real routes, database and files: a deleted song is seen nowhere, comes back whole, and its files go when
// it leaves the bin.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'trash-'));
const audioDir = path.join(dir, 'audio');
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = audioDir;
vi.mock('../middleware/auth.js', () => {
  const user = (req: any, _res: any, next: any) => { req.user = { id: String(req.headers['x-user'] ?? 'u1'), username: 'sion' }; next(); };
  return { authMiddleware: user, optionalAuthMiddleware: user };
});

let db: any;
let trash: typeof import('../services/song-trash.js');
let server: http.Server;
let base = '';
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ db } = await import('../db/pool.js'));
  await import('../db/migrate.js');
  trash = await import('../services/song-trash.js');
  const app = express();
  app.use(express.json());
  for (const name of ['songs', 'playlists', 'users', 'trash']) app.use(`/api/${name}`, (await import(`./${name}.ts`)).default);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(() => { server.close(); db.close(); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const file = (name: string) => path.join(audioDir, 'u1', name);
const add = (id: string, audio = `${id}.flac`, user = 'u1') => {
  writeFileSync(file(audio), 'sound');
  writeFileSync(file(`${id}.jpg`), 'cover');
  db.prepare('INSERT INTO songs (id, user_id, title, audio_url, cover_url, is_public) VALUES (?, ?, ?, ?, ?, 1)').run(id, user, `Song ${id}`, `/audio/u1/${audio}`, `/audio/u1/${id}.jpg`);
};
beforeEach(() => {
  mkdirSync(path.join(audioDir, 'u1'), { recursive: true });
  db.exec('DELETE FROM users');
  for (const id of ['u1', 'u2']) db.prepare('INSERT INTO users (id, username) VALUES (?, ?)').run(id, id);
  add('a'); add('b');
  db.exec("INSERT INTO playlists (id, user_id, name, is_public, kind) VALUES ('p', 'u1', 'Mine', 1, 'playlist'), ('w', 'u1', 'Work', 0, 'workspace')");
  db.exec("INSERT INTO playlist_songs (playlist_id, song_id, position) VALUES ('p', 'a', 1), ('p', 'b', 2), ('w', 'a', 1)");
  db.exec("INSERT INTO liked_songs (user_id, song_id) VALUES ('u1', 'a')");
});
const call = async (method: string, route: string, body?: object, user = 'u1') => {
  const r = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', 'x-user': user }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const ids = (rows: any[]) => rows.map((s) => s.id).sort();
/** Everywhere a song is listed or counted. */
const seen = async () => ({
  mine: ids((await call('GET', '/songs')).body.songs),
  liked: ids((await call('GET', '/songs/liked/list')).body.songs),
  shared: ids((await call('GET', '/songs/public')).body.songs),
  featured: ids((await call('GET', '/songs/public/featured')).body.songs),
  profile: ids((await call('GET', '/users/u1/songs')).body.songs),
  playlist: ids((await call('GET', '/playlists/p')).body.songs),
  counts: (await call('GET', '/playlists')).body.playlists.map((p: any) => `${p.id}${p.song_count}`).sort(),
  profileCount: (await call('GET', '/users/u1/playlists')).body.playlists[0].song_count,
  filed: (await call('GET', '/playlists/workspace-song-ids')).body.songIds,
});

it('a deleted song is seen nowhere, keeps its files, and comes back with its playlists and its heart', async () => {
  const before = await seen();
  expect((await call('DELETE', '/songs/a')).status).toBe(200);
  expect(await seen()).toEqual({ mine: ['b'], liked: [], shared: ['b'], featured: ['b'], profile: ['b'], playlist: ['b'], counts: ['p1', 'w0'], profileCount: 1, filed: [] });
  for (const [method, route] of [['GET', '/songs/a'], ['GET', '/songs/a/full'], ['PATCH', '/songs/a'], ['DELETE', '/songs/a']]) {
    expect((await call(method, route, method === 'PATCH' ? { title: 'x' } : undefined)).status, `${method} ${route}`).toBe(404);
  }
  expect(existsSync(file('a.flac'))).toBe(true);

  const { songs, bytes, days } = (await call('GET', '/trash')).body;
  expect(songs).toMatchObject([{ id: 'a', title: 'Song a', days_left: 30, bytes: 10 }]);
  expect([bytes, days]).toEqual([10, 30]);

  expect((await call('POST', '/trash/restore', { ids: ['a'] })).body).toEqual({ restored: 1 });
  expect(await seen()).toEqual(before);
  expect((await call('GET', '/trash')).body.songs).toEqual([]);
});

it('emptying the bin takes the songs and their files, and nothing else', async () => {
  await call('DELETE', '/songs/a');
  expect((await call('POST', '/trash/empty')).body).toEqual({ removed: 1, failed: 0 });
  expect(['a.flac', 'a.jpg', 'b.flac', 'b.jpg'].map((f) => existsSync(file(f)))).toEqual([false, false, true, true]);
  expect((await call('GET', '/songs')).body.songs).toHaveLength(1);
});

it('one song leaves the bin for good while the other stays; a song of the library cannot be removed that way', async () => {
  await call('DELETE', '/songs/a');
  add('c'); await call('DELETE', '/songs/c');
  expect((await call('POST', '/trash/empty', { ids: ['c', 'b'] })).body.removed).toBe(1);
  expect(ids((await call('GET', '/trash')).body.songs)).toEqual(['a']);
  expect(existsSync(file('b.flac'))).toBe(true);
});

it('a file that another song still uses stays', async () => {
  add('c', 'a.flac');
  await call('DELETE', '/songs/a');
  await call('POST', '/trash/empty');
  expect(existsSync(file('a.flac'))).toBe(true);
});

it('the bin of somebody else is not seen, restored nor emptied', async () => {
  await call('DELETE', '/songs/a');
  expect((await call('GET', '/trash', undefined, 'u2')).body.songs).toEqual([]);
  expect((await call('POST', '/trash/restore', { ids: ['a'] }, 'u2')).body.restored).toBe(0);
  expect((await call('POST', '/trash/empty', undefined, 'u2')).body.removed).toBe(0);
});

it('after 30 days, and not before, a song leaves by itself', async () => {
  await call('DELETE', '/songs/a'); await call('DELETE', '/songs/b');
  db.exec("UPDATE songs SET deleted_at = datetime('now', '-31 days') WHERE id = 'a'; UPDATE songs SET deleted_at = datetime('now', '-29 days') WHERE id = 'b'");
  expect(await trash.removeOldTrash()).toBe(1);
  expect((await call('GET', '/trash')).body.songs).toMatchObject([{ id: 'b', days_left: 1 }]);
});

it('a request without a list of songs restores nothing', async () => {
  expect((await call('POST', '/trash/restore', {})).status).toBe(400);
  expect((await call('POST', '/trash/empty', { ids: 'a' })).status).toBe(400);
});
