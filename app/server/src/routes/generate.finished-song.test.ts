// @vitest-environment node
// A song belongs to the server from its request to the library: no page has to be open. Real routes, queue and database, and an
// engine that answers over HTTP. The song used to be stored by the status request of the page: with the page closed, it was made
// and never kept, and a restart showed "Job not found".
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'finished-song-'));
const audioDir = path.join(dir, 'audio');
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = audioDir;
process.env.ACESTEP_PATH = path.join(dir, 'engine');
const outputs = path.join(dir, 'engine', 'gradio_outputs', 'batch_1');

vi.mock('../services/audio-duration.js', () => ({ getAudioDuration: () => 42 }));

let given: string[] = []; // the songs the engine was asked for
let answers: Array<object | null> = []; // null: still being made
const engine = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const answer = (value: object) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
    if (req.url === '/v1/studio/generate') {
      given.push(JSON.parse(body).captions);
      return answer({ task_id: String(given.length - 1) });
    }
    const n = req.url?.split('/tasks/')[1];
    return answer(n === undefined ? { data: { status: 'ok' } } : answers[Number(n)] ?? { status: 'running' });
  });
});
const made = (name: string) => {
  mkdirSync(outputs, { recursive: true });
  const file = path.join(outputs, name);
  writeFileSync(file, Buffer.alloc(3000, 1));
  return { status: 'succeeded', result: { audio_paths: [file], generation_info: 'BPM: 91', status: 'ok', seed: '7', lrcs: ['[00:01.00]la la'] } };
};

let server: http.Server;
let base = '';
let token = '';
let db: any;
const listen = (s: http.Server) => new Promise<string>((done) => {
  s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
});
const until = async (check: () => boolean) => {
  for (let i = 0; i < 800 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};
const create = async (title: string, more: object = {}) => ((await (await fetch(base, {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ customMode: true, style: title, lyrics: 'la la', title, duration: 30, ...more }),
})).json()) as any).jobId as string;
const status = async (id: string) => (await (await fetch(`${base}/status/${id}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as any;
const row = (id: string) => db.prepare('SELECT * FROM generation_jobs WHERE id = ?').get(id);
const songsNamed = (title: string) => db.prepare('SELECT * FROM songs WHERE title = ?').all(title) as any[];

beforeAll(async () => {
  mkdirSync(audioDir, { recursive: true });
  process.env.ACESTEP_API_URL = await listen(engine);
  ({ db } = await import('../db/pool.js'));
  await import('../db/migrate.js');
  const { config } = await import('../config/index.js');
  const jwt = (await import('jsonwebtoken')).default;
  db.prepare('INSERT INTO users (id, username) VALUES (?, ?)').run('u1', 'Ana');
  token = jwt.sign({ id: 'u1', username: 'Ana' }, config.jwt.secret);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use('/api/generate', (await import('./generate.js')).default);
  server = http.createServer(app);
  base = `${await listen(server)}/api/generate`;
});
afterAll(() => { server.close(); engine.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { given = []; answers = []; });

describe('a finished song', () => {
  it('is in the library with no page asking for it, and its row says so', async () => {
    answers[0] = made('a.mp3');
    const id = await create('nobody watching');
    await until(() => row(id).status === 'succeeded');
    const [song, ...others] = songsNamed('nobody watching');
    expect(others).toEqual([]);
    expect(song).toMatchObject({ user_id: 'u1', lyrics: 'la la', bpm: 91, duration: 42, lrc_content: '[00:01.00]la la' });
    expect(existsSync(path.join(audioDir, song.audio_url.replace('/audio/', '')))).toBe(true);
    // The engine's copy is not left behind.
    expect(readdirSync(audioDir).filter((f) => f.startsWith('job_'))).toEqual([]);
  }, 20000);

  it('bears the name of the language model that ran, not of the one asked for', async () => {
    const { loaded } = await import('../services/loaded-models.js');
    const before = { ...loaded };
    for (const [n, lm] of ['acestep-5Hz-lm-0.6B', ''].entries()) {
      Object.assign(loaded, { lm, lmBackend: 'pt' });
      answers[n] = made(`lm${n}.mp3`);
      const id = await create(`lm ${n}`, { lmModel: 'acestep-5Hz-lm-4B', lmBackend: 'vllm' });
      await until(() => row(id).status === 'succeeded');
      expect([songsNamed(`lm ${n}`)[0].lm_model, songsNamed(`lm ${n}`)[0].lm_backend]).toEqual(lm ? [lm, 'pt'] : [null, null]);
    }
    Object.assign(loaded, before);
  }, 20000);

  it('is stored once, and the page that asks (several times) is told where it is', async () => {
    answers[0] = made('b.flac');
    const id = await create('watched', { audioFormat: 'flac' });
    await until(() => row(id).status !== 'queued');
    let seen: any = {};
    for (let i = 0; i < 400 && seen.status !== 'succeeded'; i++) {
      [seen] = await Promise.all([status(id), status(id), status(id)]);
      if (seen.status !== 'succeeded') await new Promise((r) => setTimeout(r, 10));
    }
    const stored = songsNamed('watched');
    expect(stored).toHaveLength(1);
    expect(stored[0].audio_url).toMatch(/\.flac$/);
    expect(seen.result.audioUrls).toEqual([stored[0].audio_url]);
    expect((await status(id)).result.audioUrls).toEqual([stored[0].audio_url]);
  }, 20000);

  it('kept as a WAV by the engine (the MP3 could not be made) is stored as the WAV it is', async () => {
    answers[0] = made('kept.wav');
    const id = await create('wav kept');
    await until(() => row(id).status === 'succeeded');
    const url = songsNamed('wav kept')[0].audio_url;
    expect(url).toMatch(/\.wav$/);
    expect(readFileSync(path.join(audioDir, url.replace('/audio/', '')))).toEqual(Buffer.alloc(3000, 1)); // no MP3 tags before it
  }, 20000);

  it.each(['opus', 'aac'])('made in %s is kept too: it was said to be done, and was nowhere', async (format) => {
    answers[0] = made(`made.${format}`);
    const id = await create(`in ${format}`, { audioFormat: format });
    await until(() => row(id).status !== 'queued' && row(id).status !== 'running' && row(id).status !== 'pending');
    expect(songsNamed(`in ${format}`).map((s) => path.extname(s.audio_url))).toEqual([`.${format}`]);
  }, 20000);

  it('says how long it took to make, not how long it waited', async () => {
    const first = await create('first');
    const second = await create('second');
    await new Promise((r) => setTimeout(r, 5000));
    answers[0] = made('t1.mp3');
    answers[1] = made('t2.mp3');
    await until(() => row(second).status === 'succeeded');
    expect(row(first).status).toBe('succeeded');
    expect(songsNamed('first')[0].generation_time).toBeGreaterThanOrEqual(5);
    expect(songsNamed('second')[0].generation_time).toBeLessThan(5);
  }, 30000);

  it('keeps every setting it was made with, and nothing the page should not send', async () => {
    const { GENERATION_FIELDS } = await import('../../../shared/generation-params.js');
    const all = Object.fromEntries(Object.keys(GENERATION_FIELDS).map((k) => [k, 1]));
    answers[0] = made('all.mp3');
    const id = await create('every setting', { ...all, title: 'every setting', style: 's', lyrics: 'l', taskType: 'text2music', cover: undefined, workspaceId: undefined,
      ditModel: 'acestep-v15-turbo', prompt: 'p', audioFormat: 'mp3', sourceAudioUrl: '', referenceAudioUrl: '', instrumental: false, completeTrackClasses: [], trackName: '', customMode: true, acestep_task_id: 'x' });
    await until(() => row(id).status === 'succeeded');
    const kept = JSON.parse(songsNamed('every setting')[0].generation_params);
    const missing = Object.keys(GENERATION_FIELDS).filter((k) => !(k in kept) && !['cover', 'workspaceId'].includes(k));
    expect(missing).toEqual([]);
    expect(kept.acestep_task_id).toBeUndefined();
  }, 20000);

  it('goes into the workspace it was asked from', async () => {
    db.prepare("INSERT INTO playlists (id, user_id, name, kind) VALUES ('w1', 'u1', 'My album', 'workspace')").run();
    answers[0] = made('w.mp3');
    const id = await create('filed', { workspaceId: 'w1' });
    await until(() => row(id).status === 'succeeded');
    expect(db.prepare("SELECT song_id FROM playlist_songs WHERE playlist_id = 'w1'").all()).toEqual([{ song_id: songsNamed('filed')[0].id }]);
  }, 20000);

  it('that cannot be stored under the user folder points to the engine copy, which stays', async () => {
    const { LocalStorageProvider } = await import('../services/storage/local.js');
    const refused = vi.spyOn(LocalStorageProvider.prototype, 'upload').mockRejectedValue(new Error('disk full'));
    answers[0] = made('x.mp3');
    const id = await create('no room');
    await until(() => row(id).status === 'succeeded');
    refused.mockRestore();
    const url = songsNamed('no room')[0].audio_url;
    expect(url).toMatch(/^\/audio\/job_/);
    const file = path.join(audioDir, url.replace('/audio/', ''));
    expect(existsSync(file)).toBe(true);
    rmSync(file);
  }, 20000);

  it('keeps the model it was made with', async () => {
    const { loaded } = await import('../services/loaded-models.js');
    loaded.dit = 'acestep-v15-xl-sft';
    answers[0] = made('c.mp3');
    const id = await create('its model');
    await until(() => row(id).status === 'succeeded');
    expect(songsNamed('its model')[0].dit_model).toBe('acestep-v15-xl-sft');
  }, 20000);

  it('that failed says why, with no page asking', async () => {
    answers[0] = { status: 'failed', error: 'the model went away' };
    const id = await create('fails');
    await until(() => row(id).status === 'failed');
    expect(row(id).error).toContain('the model went away');
    expect(songsNamed('fails')).toEqual([]);
  }, 20000);

  it('stopped by the user as it ended does not come back', async () => {
    const id = await create('stopped');
    await until(() => given.length === 1);
    db.prepare("UPDATE generation_jobs SET status = 'failed', error = 'Cancelled by user' WHERE id = ?").run(id);
    answers[0] = made('d.mp3');
    const { hasUnfinishedGeneration } = await import('../services/acestep.js');
    await until(() => !hasUnfinishedGeneration());
    await new Promise((r) => setTimeout(r, 100));
    expect(songsNamed('stopped')).toEqual([]);
    expect(row(id)).toMatchObject({ status: 'failed', error: 'Cancelled by user' });
    expect(readdirSync(audioDir).filter((f) => f.startsWith('job_'))).toEqual([]);
  }, 20000);
});

describe('a full queue', () => {
  it('refuses the eleventh song, says so, and leaves no row waiting for ever', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push(await create(`q${i}`));
    const refused = await fetch(base, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ customMode: true, style: 'eleventh', title: 'eleventh', lyrics: 'la' }),
    });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: 'queue_full' });
    const left = db.prepare("SELECT status FROM generation_jobs WHERE json_extract(params, '$.title') = 'eleventh'").all();
    expect(left).toEqual([{ status: 'failed' }]);
    await fetch(`${base}/reset`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    answers[0] = { status: 'failed', error: 'Generation cancelled' };
    const { hasUnfinishedGeneration } = await import('../services/acestep.js');
    const { work } = await import('../services/work.js');
    await until(() => !hasUnfinishedGeneration() && !work.has('song'));
  }, 20000);
});

describe('a song that takes more than an hour', () => {
  it('is not forgotten, nor the one that waits behind it', async () => {
    const long = await create('long');
    const waiting = await create('waiting');
    await until(() => given.length === 1);
    const { cleanupOldJobs } = await import('../services/acestep.js');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 3600_000);
    cleanupOldJobs();
    now.mockRestore();
    expect((await status(long)).status).toBe('running');
    expect((await status(waiting)).status).toBe('queued');
    answers[0] = made('e.mp3');
    answers[1] = made('f.mp3');
    await until(() => row(waiting).status === 'succeeded');
    expect(songsNamed('long')).toHaveLength(1);
    expect(songsNamed('waiting')).toHaveLength(1);
  }, 20000);
});

describe('what a stop of the Studio left behind', () => {
  const left = (id: string, task: string, state: string, error: string | null) => db.prepare(
    `INSERT INTO generation_jobs (id, user_id, acestep_task_id, status, params, error, created_at, updated_at)
     VALUES (?, 'u1', ?, ?, ?, ?, datetime('now'), datetime('now'))`,
  ).run(id, task, state, JSON.stringify({ title: `left ${id}`, style: 's', lyrics: 'la', customMode: true }), error);

  it('a song whose audio is there goes into the library; one without audio is marked as failed; a cancelled one stays so', async () => {
    left('r1', 'job_1700000000001_aaaaaaa', 'running', null);
    left('r2', 'job_1700000000002_bbbbbbb', 'failed', 'Job not found');
    left('r3', 'job_1700000000003_ccccccc', 'running', null);
    left('r4', 'job_1700000000004_ddddddd', 'failed', 'Cancelled by user');
    for (const t of ['1_aaaaaaa', '2_bbbbbbb', '4_ddddddd']) writeFileSync(path.join(audioDir, `job_170000000000${t}_0.mp3`), Buffer.alloc(3000, 1));

    const { recoverLeftSongs } = await import('../services/finished-songs.js');
    expect(await recoverLeftSongs()).toBe(2);

    expect(songsNamed('left r1')).toHaveLength(1);
    expect(songsNamed('left r2')).toHaveLength(1);
    expect(songsNamed('left r2')[0].duration).toBe(42);
    expect(row('r1').status).toBe('succeeded');
    expect(row('r3')).toMatchObject({ status: 'failed' });
    expect(row('r3').error).toContain('stopped before');
    expect(row('r4')).toMatchObject({ status: 'failed', error: 'Cancelled by user' });
    expect(songsNamed('left r4')).toEqual([]);
    // A second start finds nothing more to do.
    expect(await recoverLeftSongs()).toBe(0);
    expect(songsNamed('left r1')).toHaveLength(1);
  }, 20000);
});
