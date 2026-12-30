// @vitest-environment node
// What the page lets through, the server takes: Extract, Lego, Cover and Repaint need only their source audio. The page's own rule is
// compared with the answers of the real route, for every mix of filled and empty fields.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { hasNothingToSend } from '../../../utils/nothingToSend.js';

const dir = mkdtempSync(path.join(tmpdir(), 'same-rule-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = path.join(dir, 'audio');
vi.mock('../middleware/auth.js', () => {
  const user = (req: any, _res: any, next: any) => { req.user = { id: 'u1' }; next(); };
  return { authMiddleware: user, optionalAuthMiddleware: user };
});
vi.mock('../services/acestep.js', async (original) => ({ ...await original<object>(), generateMusicViaAPI: async () => ({ jobId: 'engine-job' }) }));
let server: http.Server;
let url = '';
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await import('../db/migrate.js');
  const { pool } = await import('../db/pool.js');
  await pool.query("INSERT INTO users (id, username) VALUES ('u1', 'tester')");
  const app = express();
  app.use(express.json());
  app.use('/generate', (await import('./generate.js')).default);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/generate`;
});
afterAll(() => { server.close(); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const ask = async (body: object) => (await fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customMode: true, title: '', instrumental: false, style: '', lyrics: '', ...body }),
})).status;

describe('the page and the server follow the same rule', () => {
  it.each(['cover', 'repaint', 'extract', 'lego'])('%s with its source alone is taken', async (taskType) => {
    expect(await ask({ taskType, trackName: 'vocals', sourceAudioUrl: '/audio/a.mp3' })).toBe(200);
  });

  it('for every mix of style, lyrics, reference and source, empty, blank or filled', async () => {
    const values = ['', '  ', 'x'];
    for (const style of values) for (const lyrics of values) for (const referenceAudioUrl of values) for (const sourceAudioUrl of values) {
      const fields = { style, lyrics, referenceAudioUrl, sourceAudioUrl };
      expect(await ask(fields), JSON.stringify(fields)).toBe(hasNothingToSend({ ...fields, description: '' }) ? 400 : 200);
    }
  });
});
