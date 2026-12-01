// @vitest-environment node
//
// Every route that lists or shows songs returns the same song fields. Each SELECT used to carry its own column list, and they
// drifted: the liked list had no BPM, key, time signature, caption or synced lyrics, a song's page no synced lyrics, a playlist
// almost nothing. They now share SONG_COLUMNS (db/song-columns.ts).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const dir = mkdtempSync(path.join(tmpdir(), 'song-fields-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

const FIELDS: Record<string, unknown> = {
  title: 'Dans ses pas', lyrics: '[verse]\nla', style: 'chanson', caption: 'a french song', cover_url: '/covers/x.png',
  audio_url: 'http://example.test/a.mp3', duration: 180, bpm: 96, key_scale: 'A minor', time_signature: '4',
  tags: '["pop"]', is_public: 1, like_count: 1, view_count: 3, generation_params: '{"seed":1}', dit_model: 'acestep-v15-turbo',
  lm_model: 'acestep-5Hz-lm-1.7B', lm_backend: 'pt', generation_time: 42, lrc_content: '[00:01.00]la', openrouter_model: 'x/y',
};
const EXPECTED = ['id', 'user_id', ...Object.keys(FIELDS), 'created_at'];

let server: http.Server;
let base = '';
let token = '';

beforeAll(async () => {
  const { db } = await import('../db/pool.js');
  await import('../db/migrate.js');
  const { config } = await import('../config/index.js');
  const jwt = (await import('jsonwebtoken')).default;
  db.prepare("INSERT INTO users (id, username) VALUES ('u1', 'sion')").run();
  const cols = Object.keys(FIELDS);
  db.prepare(`INSERT INTO songs (id, user_id, is_featured, ${cols.join(', ')}) VALUES ('s1', 'u1', 1, ${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => FIELDS[c]));
  db.prepare("INSERT INTO liked_songs (user_id, song_id) VALUES ('u1', 's1')").run();
  db.prepare("INSERT INTO playlists (id, user_id, name, is_public) VALUES ('p1', 'u1', 'mix', 1)").run();
  db.prepare("INSERT INTO playlist_songs (playlist_id, song_id, position) VALUES ('p1', 's1', 0)").run();
  token = jwt.sign({ id: 'u1', username: 'sion' }, config.jwt.secret);

  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use('/api/songs', (await import('./songs.js')).default);
  app.use('/api/playlists', (await import('./playlists.js')).default);
  app.use('/api/users', (await import('./users.js')).default);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

const get = async (url: string) => {
  const res = await fetch(base + url, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status, url).toBe(200);
  return res.json() as Promise<any>;
};

const ROUTES: Array<[string, (body: any) => any]> = [
  ['/api/songs', (b) => b.songs[0]],
  ['/api/songs/public/featured', (b) => b.songs[0]],
  ['/api/songs/public', (b) => b.songs[0]],
  ['/api/songs/s1', (b) => b.song],
  ['/api/songs/s1/full', (b) => b.song],
  ['/api/songs/liked/list', (b) => b.songs[0]],
  ['/api/playlists/p1', (b) => b.songs[0]],
  ['/api/users/sion/songs', (b) => b.songs[0]],
];

describe('song fields', () => {
  for (const [url, pick] of ROUTES) {
    it(`${url} returns every song field`, async () => {
      const song = pick(await get(url));
      expect(song, url).toBeTruthy();
      const missing = EXPECTED.filter((f) => !(f in song));
      expect(missing, url).toEqual([]);
      expect(song.bpm).toBe(96);
      expect(song.lrc_content).toBe('[00:01.00]la');
    });
  }
});
