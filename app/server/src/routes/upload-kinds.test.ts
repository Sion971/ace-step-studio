// @vitest-environment node
// Every door for an audio takes the same kinds, and says a refusal the same way.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'kinds-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = path.join(dir, 'audio');
vi.mock('../middleware/auth.js', () => {
  const user = (req: any, _res: any, next: any) => { req.user = { id: 'u1' }; next(); };
  return { authMiddleware: user, optionalAuthMiddleware: user };
});
let server: http.Server;
let base = '';
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await import('../db/migrate.js');
  const app = express();
  app.use('/songs', (await import('./songs.js')).default);
  app.use('/generate', (await import('./generate.js')).default);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const send = async (route: string, name: string, type: string) => {
  const form = new FormData();
  form.append('audio', new Blob(['x'], { type }), name);
  const r = await fetch(base + route, { method: 'POST', body: form });
  return { status: r.status, body: await r.json().catch(() => null) as { code?: string } | null };
};

it.each(['/songs/upload-audio', '/generate/upload-audio'])('%s', async (route) => {
  for (const [name, type] of [['a.opus', 'application/octet-stream'], ['blob', 'audio/webm;codecs=opus'], ['a.mp3', 'audio/mpeg']]) expect((await send(route, name, type)).status, name).toBeLessThan(300);
  expect(await send(route, 'a.pdf', 'application/pdf')).toMatchObject({ status: 415, body: { code: 'audio_kind' } });
});

it('two files sent in the same millisecond are two files', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  const urls = await Promise.all([1, 2, 3].map(async () => ((await send('/songs/upload-audio', 'a.mp3', 'audio/mpeg')).body as { audioUrl: string }).audioUrl));
  vi.mocked(Date.now).mockRestore();
  expect(new Set(urls).size).toBe(3);
});
