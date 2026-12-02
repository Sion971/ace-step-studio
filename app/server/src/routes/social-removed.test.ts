// @vitest-environment node
//
// The Studio is a local app: the social features inherited from the online version (comments, followers, contact form) had
// server routes and client functions but no screen. They are gone. What the Search page shows (featured songs, creators and
// playlists) stays.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const dir = mkdtempSync(path.join(tmpdir(), 'social-removed-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');

let server: http.Server;
let base = '';
let token = '';

beforeAll(async () => {
  const { db } = await import('../db/pool.js');
  await import('../db/migrate.js');
  const { config } = await import('../config/index.js');
  const jwt = (await import('jsonwebtoken')).default;
  db.prepare("INSERT INTO users (id, username) VALUES ('u1', 'sion')").run();
  db.prepare("INSERT INTO songs (id, user_id, title, is_public, is_featured) VALUES ('s1', 'u1', 'x', 1, 1)").run();
  token = jwt.sign({ id: 'u1', username: 'sion' }, config.jwt.secret);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use('/api/songs', (await import('./songs.js')).default);
  app.use('/api/users', (await import('./users.js')).default);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

const call = (method: string, url: string, body?: unknown) =>
  fetch(base + url, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

describe('social features removed', () => {
  it('has no comment routes', async () => {
    expect((await call('GET', '/api/songs/s1/comments')).status).toBe(404);
    expect((await call('POST', '/api/songs/s1/comments', { content: 'hi' })).status).toBe(404);
    expect((await call('DELETE', '/api/songs/comments/c1')).status).toBe(404);
  });

  it('has no follower routes', async () => {
    for (const [m, u] of [['POST', '/api/users/sion/follow'], ['GET', '/api/users/sion/followers'], ['GET', '/api/users/sion/following'], ['GET', '/api/users/sion/stats']])
      expect((await call(m, u)).status, u).toBe(404);
  });

  it('has no contact form', () => {
    expect(existsSync(new URL('./contact.ts', import.meta.url))).toBe(false);
    expect(readFileSync(new URL('../index.ts', import.meta.url), 'utf8')).not.toMatch(/contact/i);
  });

  it('keeps what the Search page shows, without follower counts', async () => {
    const full = await (await call('GET', '/api/songs/s1/full')).json();
    expect(full.song.id).toBe('s1');
    expect(full).not.toHaveProperty('comments');
    const featured = await (await call('GET', '/api/users/public/featured')).json();
    expect(featured.creators[0].username).toBe('sion');
    expect(featured.creators[0]).not.toHaveProperty('follower_count');
    expect((await call('GET', '/api/songs/public/featured')).status).toBe(200);
  });
});
