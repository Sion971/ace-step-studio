// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const dir = mkdtempSync(path.join(tmpdir(), 'backup-route-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = path.join(dir, 'audio');

let server: http.Server;
let base = '';
let token = '';
let holds = 0;
let releases = 0;

beforeAll(async () => {
  const { db } = await import('../db/pool.js');
  await import('../db/migrate.js');
  const { config } = await import('../config/index.js');
  const jwt = (await import('jsonwebtoken')).default;
  db.prepare("INSERT INTO users (id, username) VALUES ('u1', 'sion')").run();
  token = jwt.sign({ id: 'u1', username: 'sion' }, config.jwt.secret);
  const express = (await import('express')).default;
  const app = express();
  const { createBackupRouter } = await import('./backup.js');
  app.use(express.json());
  app.use('/api/backup', createBackupRouter({ hold: () => { holds += 1; return () => { releases += 1; }; } }));
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

const ticket = async () => (await (await fetch(`${base}/api/backup/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })).json()).ticket as string;

describe('library export', () => {
  it('needs a signed-in page to get a ticket', async () => {
    expect((await fetch(`${base}/api/backup/ticket`, { method: 'POST' })).status).toBe(401);
  });

  it('refuses a download without a valid ticket', async () => {
    expect((await fetch(`${base}/api/backup/export`)).status).toBe(403);
    expect((await fetch(`${base}/api/backup/export?ticket=nope`)).status).toBe(403);
  });

  it('downloads a .tar with a valid ticket, once', async () => {
    const t = await ticket();
    expect(t).toMatch(/^[0-9a-f]{48}$/);
    const res = await fetch(`${base}/api/backup/export?ticket=${t}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/x-tar');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="ace-step-studio-backup-\d{4}-\d{2}-\d{2}\.tar"$/);
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.length).toBeGreaterThan(1024);
    expect(body.includes(Buffer.from('MANIFEST.txt'))).toBe(true);
    expect((await fetch(`${base}/api/backup/export?ticket=${t}`)).status).toBe(403);
  });

  it('keeps the Studio alive while the archive streams (quit-on-close), and lets go once it is sent', async () => {
    const before = { holds, releases };
    const res = await fetch(`${base}/api/backup/export?ticket=${await ticket()}`);
    expect(holds).toBe(before.holds + 1);
    await res.arrayBuffer();
    for (let i = 0; i < 50 && releases === before.releases; i++) await new Promise((r) => setTimeout(r, 10));
    expect(releases).toBe(before.releases + 1);
  });
});

describe('library restore', () => {
  const call = async (method: string, route: string, body?: BodyInit, type = 'application/x-tar') => {
    const r = await fetch(`${base}/api/backup/restore${route}`, { method, body, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': type } : {}) } });
    return { status: r.status, body: (await r.json()) as any };
  };

  it('needs a signed-in page', async () => {
    for (const [method, route] of [['GET', ''], ['PUT', ''], ['DELETE', ''], ['POST', '/confirm'], ['POST', '/room'], ['POST', '/previous/x'], ['DELETE', '/previous/x']]) {
      expect((await fetch(`${base}/api/backup/restore${route}`, { method })).status, `${method} ${route}`).toBe(401);
    }
  });

  it('takes the archive exported, shows it, waits for the yes, and can be cancelled', async () => {
    const archive = await (await fetch(`${base}/api/backup/export?ticket=${await ticket()}`)).arrayBuffer();
    const { db } = await import('../db/pool.js');
    expect(await call('PUT', '', archive)).toMatchObject({ status: 200, body: { asked: false, checked: { songs: 0, playlists: 0 } } });
    expect(await call('POST', '/confirm')).toMatchObject({ status: 200, body: { asked: true } });
    expect((await call('GET', '')).body.asked).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 }); // nothing changes while the Studio runs
    expect(await call('DELETE', '')).toMatchObject({ status: 200, body: { asked: false, checked: null } });
    expect((await call('POST', '/confirm')).status).toBe(404);
    expect((await call('POST', '/previous/before-restore-2026')).status).toBe(404);
  });

  it('says why a file is refused', async () => {
    expect(await call('PUT', '', 'x'.repeat(5000))).toMatchObject({ status: 400, body: { code: 'not_a_backup' } });
    expect(await call('POST', '/room', JSON.stringify({ bytes: 1e18 }), 'application/json')).toMatchObject({ status: 507, body: { code: 'disk_full' } });
    expect((await call('POST', '/room', JSON.stringify({ bytes: 10 }), 'application/json')).status).toBe(200);
  });
});
