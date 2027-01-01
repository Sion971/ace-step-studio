// @vitest-environment node
// "Time the lyrics again", then a karaoke video: Whisper listened to the same song twice, half a minute each.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'realign-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = path.join(dir, 'audio');
const WORDS = 'deux silhouettes sous un ciel qui pleure'.split(' ').map((word, i) => ({ start: i + 5, end: i + 5.5, word: ` ${word}` }));
const transcribe = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth.js', () => {
  const pass = (req: any, _res: any, next: any) => { req.user = { id: 'u1' }; next(); };
  return { authMiddleware: pass, optionalAuthMiddleware: pass };
});
vi.mock('../services/whisper.js', async (original) => ({ ...(await original<object>()), transcribeWordsWithWhisper: transcribe, findWhisperExecutable: async () => 'whisper' }));

let db: any;
let server: http.Server;
let base = '';
let findHeardWords: typeof import('../services/video-words.js').findHeardWords;
const file = path.join(dir, 'audio', 'u1', 's.flac');
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ db } = await import('../db/pool.js'));
  await import('../db/migrate.js');
  ({ findHeardWords } = await import('../services/video-words.js'));
  db.prepare("INSERT INTO users (id, username) VALUES ('u1', 'sion')").run();
  db.prepare("INSERT INTO songs (id, user_id, title, lyrics, style, audio_url, duration) VALUES ('s', 'u1', 't', ?, 'pop', '/audio/u1/s.flac', 30)").run('Deux silhouettes\nSous un ciel qui pleure');
  const app = express();
  app.use('/songs', (await import('./songs.js')).default);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => {
  delete process.env.WHISPER_MODEL;
  rmSync(path.join(dir, 'audio'), { recursive: true, force: true });
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'x');
  transcribe.mockReset().mockResolvedValue({ language: 'fr', words: WORDS });
});
afterAll(() => { server.close(); db.close(); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const realign = async () => { const r = await fetch(`${base}/songs/s/realign-lyrics`, { method: 'POST' }); return { status: r.status, body: await r.json() as any }; };
const video = () => findHeardWords('/audio/u1/s.flac', file, { whisper: true });

it('the words heard to time the lyrics serve the video, and the other way round', async () => {
  const first = await realign();
  expect(first).toMatchObject({ status: 200, body: { matchedWords: 7, totalWords: 7 } });
  expect((await video()).source).toBe('cache');
  expect((await realign()).body.lrcContent).toBe(first.body.lrcContent);
  expect(transcribe).toHaveBeenCalledTimes(1);
});

it('with another Whisper model, timing the lyrics again listens again', async () => {
  await video();
  process.env.WHISPER_MODEL = 'large-v3';
  expect((await realign()).status).toBe(200);
  expect(transcribe).toHaveBeenCalledTimes(2);
  expect((await video()).source).toBe('cache');
});

it('says when Whisper failed, when it heard too little, and when the file is gone', async () => {
  transcribe.mockResolvedValue(null);
  expect(await realign()).toMatchObject({ status: 502, body: { code: 'WHISPER_FAILED' } });
  transcribe.mockResolvedValue({ language: 'fr', words: [] });
  expect(await realign()).toMatchObject({ status: 422, body: { code: 'TOO_FEW_WORDS' } });
  expect(readdirSync(path.dirname(file))).toEqual(['s.flac']);
  rmSync(file);
  expect(await realign()).toMatchObject({ status: 422, body: { code: 'NO_AUDIO' } });
});
