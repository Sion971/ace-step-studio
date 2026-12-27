// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mocks = vi.hoisted(() => ({ dir: '', whisper: '/usr/bin/whisper' as string | null, find: vi.fn() }));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_q: unknown, _s: unknown, next: () => void) => next() }));
vi.mock('../middleware/training-busy.js', () => ({ blockWhileTraining: (_q: unknown, _s: unknown, next: () => void) => next() }));
vi.mock('../services/whisper.js', () => ({ findWhisperExecutable: async () => mocks.whisper }));
vi.mock('../services/video-words.js', () => ({ findHeardWords: mocks.find }));
vi.mock('../config/index.js', () => ({ config: { storage: { get audioDir() { return mocks.dir; } } } }));
const { default: router } = await import('./sung-words.js');

describe('POST /api/sung-words', () => {
  let server: Server; let url = '';
  beforeAll(async () => {
    mocks.dir = mkdtempSync(path.join(os.tmpdir(), 'sung-'));
    writeFileSync(path.join(mocks.dir, 's.flac'), 'x');
    const app = express();
    app.use(express.json(), router);
    server = await new Promise<Server>(resolve => { const s = app.listen(0, () => resolve(s)); });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(() => { server.close(); rmSync(mocks.dir, { recursive: true, force: true }); });
  beforeEach(() => {
    mocks.whisper = '/usr/bin/whisper';
    mocks.find.mockReset().mockResolvedValue({ source: 'whisper', words: [{ start: 1, end: 1.2, word: ' Mon' }, { start: 1.5, end: 2, word: ' roi' }] });
  });
  const post = async (body: unknown) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };

  it("gives the lyrics' words with their times", async () => {
    const r = await post({ audioUrl: '/audio/s.flac', lyrics: '[Verse]\nMon roi' });
    expect(r).toEqual({ status: 200, body: { words: [{ text: 'Mon', time: 1 }, { text: 'roi', time: 1.5 }], matched: 2, total: 2, heard: [1, 1.5] } });
    expect(mocks.find).toHaveBeenCalledWith('/audio/s.flac', path.join(mocks.dir, 's.flac'), expect.objectContaining({ whisper: true }));
  });
  it('says why there are none', async () => {
    expect(await post({ audioUrl: '/audio/../x' })).toMatchObject({ status: 422, body: { code: 'NO_AUDIO' } });
    expect(await post({ audioUrl: '/audio/gone.flac' })).toMatchObject({ status: 422, body: { code: 'NO_AUDIO' } });
    expect(await post({ audioUrl: '/audio/s.flac', lyrics: 'tout autre chose ici chantée longuement' })).toMatchObject({ status: 422, body: { code: 'TOO_FEW_WORDS' } });
    mocks.find.mockResolvedValue({ source: 'none', words: [] });
    expect(await post({ audioUrl: '/audio/s.flac' })).toMatchObject({ status: 422, body: { code: 'TOO_FEW_WORDS' } });
    mocks.whisper = null;
    expect(await post({ audioUrl: '/audio/s.flac' })).toMatchObject({ status: 503, body: { code: 'NO_WHISPER' } });
  });
});
