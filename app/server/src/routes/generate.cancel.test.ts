// @vitest-environment node
// The cancel button, from its request to the engine: real routes, queue and database, and an engine that answers over HTTP.
// A song has two ids, the page's (generation_jobs.id) and the queue's (acestep_task_id): the route looked for the first
// among the second, found nothing, and the song went on to its end on the card.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'cancel-route-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = path.join(dir, 'audio');

type Song = { caption: string; cancelled: boolean };
const tasks: Song[] = []; // every song the engine was given
let songs: Song[] = []; // those of the test
let cancels = 0;
const engine = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const answer = (value: object) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
    if (req.url === '/v1/studio/generate') {
      const song = { caption: JSON.parse(body).captions, cancelled: false };
      tasks.push(song);
      songs.push(song);
      return answer({ task_id: String(tasks.length - 1) });
    }
    if (req.url === '/v1/cancel') {
      cancels += 1;
      tasks[tasks.length - 1].cancelled = true;
      return answer({ data: { cancelled: true } });
    }
    const task = tasks[Number(req.url?.split('/tasks/')[1])];
    return answer(task ? (task.cancelled ? { status: 'failed', error: 'Generation cancelled' } : { status: 'running' }) : { data: { status: 'ok' } });
  });
});

let server: http.Server;
let base = '';
const tokens: Record<string, string> = {};
const listen = (s: http.Server) => new Promise<string>((done) => {
  s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
});
const until = async (check: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 400 && !(await check()); i++) await new Promise((r) => setTimeout(r, 10));
  expect(await check()).toBe(true);
};
const post = async (route: string, body?: object, user = 'u1') => (await fetch(`${base}${route}`, {
  method: 'POST', headers: { Authorization: `Bearer ${tokens[user]}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
})).json() as Promise<Record<string, any>>;
const create = async (style: string) => (await post('/', { customMode: true, style, lyrics: 'la la', title: style, duration: 30 })).jobId as string;
const status = async (id: string) => (await (await fetch(`${base}/status/${id}`, { headers: { Authorization: `Bearer ${tokens.u1}` } })).json()) as Record<string, any>;

beforeAll(async () => {
  process.env.ACESTEP_API_URL = await listen(engine);
  const { db } = await import('../db/pool.js');
  await import('../db/migrate.js');
  const { config } = await import('../config/index.js');
  const jwt = (await import('jsonwebtoken')).default;
  for (const id of ['u1', 'u2']) {
    db.prepare('INSERT INTO users (id, username) VALUES (?, ?)').run(id, id);
    tokens[id] = jwt.sign({ id, username: id }, config.jwt.secret);
  }
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use('/api/generate', (await import('./generate.js')).default);
  server = http.createServer(app);
  base = `${await listen(server)}/api/generate`;
});
afterAll(() => { server.close(); engine.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { songs = []; cancels = 0; });

describe('POST /cancel/:jobId', () => {
  it('stops on the engine the song the page names, and the next one starts', async () => {
    const first = await create('first');
    const second = await create('second');
    await until(() => songs.length === 1);

    expect(await post(`/cancel/${first}`)).toEqual({ cancelled: true });
    expect(cancels).toBe(1);
    expect(await status(first)).toMatchObject({ status: 'failed', error: 'Cancelled by user' });
    await until(() => songs.length === 2);
    expect(songs[1].caption).toContain('second');

    expect(await post(`/cancel/${second}`)).toEqual({ cancelled: true });
    expect(cancels).toBe(2);
  });

  it('takes a waiting song out of the queue without touching the one on the card', async () => {
    const first = await create('first');
    const waiting = await create('waiting');
    const last = await create('last');
    await until(() => songs.length === 1);
    expect(await post(`/cancel/${waiting}`)).toEqual({ cancelled: true });
    expect(cancels).toBe(0);
    await post(`/cancel/${first}`);
    await until(() => songs.length === 2);
    expect(songs.map((s) => s.caption).join()).not.toContain('waiting');
    await post(`/cancel/${last}`);
  });

  it('leaves the song of someone else alone', async () => {
    const mine = await create('mine');
    await until(() => songs.length === 1);
    expect(await post(`/cancel/${mine}`, {}, 'u2')).toEqual({ cancelled: false });
    expect(cancels).toBe(0);
    await post(`/cancel/${mine}`);
    expect(cancels).toBe(1);
  });
});
