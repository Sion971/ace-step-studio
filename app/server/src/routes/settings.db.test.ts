// @vitest-environment node
// The settings route, the titles of songs and the names of playlists, on a real database.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const dir = mkdtempSync(path.join(tmpdir(), 'settings-db-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

let server: http.Server;
let base = '';
let token = '';
let db: typeof import('../db/pool.js')['db'];
let pool: typeof import('../db/pool.js')['pool'];

beforeAll(async () => {
  ({ db, pool } = await import('../db/pool.js'));
  await import('../db/migrate.js');
  const { config } = await import('../config/index.js');
  const jwt = (await import('jsonwebtoken')).default;
  db.prepare("INSERT INTO users (id, username) VALUES ('u1', 'sion')").run();
  db.prepare("INSERT INTO songs (id, user_id, title, audio_url) VALUES ('s1', 'u1', 'Le soleil', '/audio/a.mp3')").run();
  token = jwt.sign({ id: 'u1', username: 'sion' }, config.jwt.secret);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use('/api/songs', (await import('./songs.js')).default);
  app.use('/api/playlists', (await import('./playlists.js')).default);
  app.use('/api/settings', (await import('./settings.js')).default);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

const call = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(base + url, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as any };
};

describe('the settings', () => {
  it('says that a read failed: the defaults it gave passed for the settings of the user', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const query = vi.spyOn(pool, 'query').mockRejectedValueOnce(new Error('disk I/O error'));
    expect((await call('GET', '/api/settings')).status).toBe(500);
    query.mockRestore();
    vi.restoreAllMocks();
  });
  it('keeps both of two writes that arrive together', async () => {
    await Promise.all([call('PUT', '/api/settings', { bpm: 90 }), call('PUT', '/api/settings', { keyScale: 'A minor' }), call('PUT', '/api/settings', { lmTopP: 0.5 })]);
    expect((await call('GET', '/api/settings')).body).toMatchObject({ bpm: 90, keyScale: 'A minor', lmTopP: 0.5 });
  });
  it('starts again from nothing when what is stored cannot be read', async () => {
    db.prepare("UPDATE users SET settings = '{broken' WHERE id = 'u1'").run();
    expect((await call('GET', '/api/settings')).body.audioFormat).toBe('mp3');
    expect((await call('PUT', '/api/settings', { bpm: 100 })).body.bpm).toBe(100);
    expect((await call('GET', '/api/settings')).body.bpm).toBe(100);
  });
});

describe('the title of a song', () => {
  it('cannot be emptied', async () => {
    for (const title of ['', '   ', null, 12]) expect((await call('PATCH', '/api/songs/s1', { title })).status, String(title)).toBe(400);
    expect(db.prepare("SELECT title FROM songs WHERE id = 's1'").get()).toEqual({ title: 'Le soleil' });
  });
  it('is trimmed, and cut at 200 characters', async () => {
    expect((await call('PATCH', '/api/songs/s1', { title: '  Dans ses pas ' })).body.song.title).toBe('Dans ses pas');
    expect((await call('PATCH', '/api/songs/s1', { title: 'a'.repeat(5000) })).body.song.title).toHaveLength(200);
    expect((await call('PATCH', '/api/songs/s1', { style: 'zouk' })).status).toBe(200);
  });
  it('follows the same rule for a new song', async () => {
    expect((await call('POST', '/api/songs', { title: ' ', audioUrl: '/audio/b.mp3' })).status).toBe(400);
    expect((await call('POST', '/api/songs', { title: 'b'.repeat(5000), audioUrl: '/audio/b.mp3' })).body.song.title).toHaveLength(200);
    const { autoTitle } = await import('../services/finished-songs.js');
    expect(autoTitle({ title: 'c'.repeat(5000) })).toHaveLength(200);
  });
});

describe('the name of a playlist or a workspace', () => {
  it('cannot be empty, is trimmed, and cut at 200 characters', async () => {
    for (const name of ['', '   ', undefined, 5]) expect((await call('POST', '/api/playlists', { name })).status, String(name)).toBe(400);
    const { playlist } = (await call('POST', '/api/playlists', { name: ` ${'n'.repeat(3000)}` })).body;
    expect(playlist.name).toHaveLength(200);
    for (const name of ['', '  ', null]) expect((await call('PATCH', `/api/playlists/${playlist.id}`, { name })).status, String(name)).toBe(400);
    expect((await call('PATCH', `/api/playlists/${playlist.id}`, { name: ' Zouk ' })).body.playlist.name).toBe('Zouk');
    expect((await call('PATCH', `/api/playlists/${playlist.id}`, { description: 'x' })).body.playlist.name).toBe('Zouk');
  });
});

describe('a song that does not exist', () => {
  it('cannot be liked, nor put in a playlist: 404', async () => {
    const { playlist } = (await call('POST', '/api/playlists', { name: 'Zouk' })).body;
    expect((await call('POST', '/api/songs/temp_1/like')).status).toBe(404);
    for (const songId of ['temp_1', undefined, 5]) expect((await call('POST', `/api/playlists/${playlist.id}/songs`, { songId })).status, String(songId)).toBe(404);
    expect((await call('POST', '/api/songs/s1/like')).body).toEqual({ liked: true });
    db.prepare("INSERT INTO songs (id, user_id, title, audio_url, deleted_at) VALUES ('binned', 'u1', 'x', '/audio/x.mp3', datetime('now'))").run();
    expect((await call('POST', '/api/songs/binned/like')).status).toBe(404);
    expect((await call('POST', `/api/playlists/${playlist.id}/songs`, { songId: 'binned' })).status).toBe(404);
    expect((await call('POST', `/api/playlists/${playlist.id}/songs`, { songId: 's1' })).status).toBe(200);
  });
});
