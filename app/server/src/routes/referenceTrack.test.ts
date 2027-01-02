// @vitest-environment node
// What is imported is a sound, and a crop keeps some of it.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'imports-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = path.join(dir, 'audio');
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.user = { id: 'u1' }; next(); } }));
const file = { sound: true as boolean | null, seconds: 10 };
vi.mock('../services/audio-duration.js', () => ({ getAudioDuration: async () => file.seconds, holdsAudio: async () => file.sound }));
const cropAudio = vi.hoisted(() => vi.fn(async () => Buffer.from('cropped')));
vi.mock('../services/audio-transcode.js', async (orig) => ({ ...(await orig<object>()), cropAudio }));

const transcribe = vi.hoisted(() => vi.fn());
vi.mock('../services/whisper.js', async (orig) => ({ ...(await orig<object>()), findWhisperExecutable: () => 'whisper', transcribeWithWhisper: transcribe }));

let db: any;
let server: http.Server;
let base = '';
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ db } = await import('../db/pool.js'));
  await import('../db/migrate.js');
  db.prepare("INSERT INTO users (id, username) VALUES ('u1', 'sion')").run();
  const app = express();
  app.use(express.json());
  app.use('/', (await import('./referenceTrack.js')).default);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  mkdirSync(path.join(dir, 'audio'), { recursive: true });
  writeFileSync(path.join(dir, 'audio', 'song.mp3'), 'x');
});
beforeEach(() => { db.exec('DELETE FROM reference_tracks'); rmSync(path.join(dir, 'audio/reference-tracks'), { recursive: true, force: true }); cropAudio.mockClear(); });
afterAll(() => { server.close(); db.close(); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const send = async (name = 'notes.mp3', type = 'audio/mpeg') => {
  const form = new FormData();
  form.append('audio', new Blob(['hello'], { type }), name);
  const r = await fetch(base, { method: 'POST', body: form });
  return { status: r.status, body: await r.json() as any };
};
const kept = () => { try { return readdirSync(path.join(dir, 'audio/reference-tracks/u1')); } catch { return []; } };
const rows = () => db.prepare('SELECT COUNT(*) AS n FROM reference_tracks').get().n as number;

it('a file that holds no sound is refused, and leaves nothing behind', async () => {
  file.sound = false;
  expect(await send()).toMatchObject({ status: 415, body: { code: 'not_audio' } });
  expect([kept(), rows()]).toEqual([[], 0]);
});

it('a sound is imported, and so is a file that nothing could check', async () => {
  for (const sound of [true, null]) { file.sound = sound; expect((await send()).status).toBe(201); }
  expect(rows()).toBe(2);
});

it('a crop that starts after the end is refused', async () => {
  const crop = async (start: number, end: number) => (await fetch(`${base}/crop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audioUrl: '/audio/song.mp3', start, end }) })).status;
  expect([await crop(50, 60), await crop(9.8, 12)]).toEqual([400, 400]);
  expect([cropAudio.mock.calls.length, rows()]).toEqual([0, 0]);
  expect(await crop(8, 60)).toBe(201);
  file.seconds = 0; // unknown: the page has checked
  expect(await crop(50, 60)).toBe(201);
});

it('voice messages (.ogg, .opus) are imported; a kind the Studio does not read is refused by name', async () => {
  file.sound = true;
  for (const [name, type] of [['PTT.ogg', 'audio/ogg'], ['PTT.opus', 'audio/ogg'], ['PTT.OPUS', 'application/octet-stream']]) expect((await send(name, type)).status, name).toBe(201);
  expect(kept().map((f) => path.extname(f)).sort()).toEqual(['.OPUS', '.ogg', '.opus']);
  expect(await send('score.pdf', 'application/pdf')).toMatchObject({ status: 415, body: { code: 'audio_kind' } });
});

it('two files imported, or cropped, in the same millisecond are two files', async () => {
  Object.assign(file, { sound: true, seconds: 10 });
  vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  const crop = () => fetch(`${base}/crop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audioUrl: '/audio/song.mp3', start: 1, end: 5 }) });
  await Promise.all([send('a.flac', 'audio/flac'), send('b.flac', 'audio/flac'), crop(), crop()]);
  vi.mocked(Date.now).mockRestore();
  expect([rows(), kept().length]).toEqual([4, 4]);
});

it('a transcription given up by the page stops Whisper; one read to the end does not', async () => {
  Object.assign(file, { sound: true, seconds: 10 });
  await send('a.flac', 'audio/flac');
  const { id } = db.prepare('SELECT id FROM reference_tracks').get();
  const ask = (signal?: AbortSignal) => fetch(`${base}/${id}/transcribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal });
  let heard: AbortSignal | undefined;
  transcribe.mockImplementation((_b: unknown, _n: unknown, signal: AbortSignal) => { heard = signal; return Promise.resolve('la la'); });
  expect(await (await ask()).json()).toEqual({ lyrics: 'la la' });
  await new Promise((r) => setTimeout(r, 20));
  expect(heard!.aborted).toBe(false);
  transcribe.mockImplementation((_b: unknown, _n: unknown, signal: AbortSignal) => { heard = signal; return new Promise((_r, no) => signal.addEventListener('abort', () => no(new Error('stopped')))); });
  const page = new AbortController();
  const given = ask(page.signal).catch(() => null);
  await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
  page.abort();
  await given;
  await vi.waitFor(() => expect(heard!.aborted).toBe(true));
});
