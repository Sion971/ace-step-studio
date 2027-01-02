// @vitest-environment node
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const asked: { route: string; body: Record<string, unknown> }[] = [];
let answer: { status: number; body: unknown } | null;
const started = vi.hoisted(() => vi.fn());
vi.mock('child_process', async (orig) => ({ ...(await orig<object>()), spawn: (...args: unknown[]) => { started(...args); throw new Error('started'); } }));
vi.mock('../services/engine-door.js', () => ({
  engineFetch: async (route: string, init: RequestInit) => {
    asked.push({ route, body: JSON.parse(String(init.body)) });
    if (!answer) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  },
}));
vi.mock('../services/acestep.js', () => ({ resolvePythonPath: () => 'python' }));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../middleware/training-busy.js', () => ({ blockWhileTraining: (_req: unknown, _res: unknown, next: () => void) => next() }));
const { default: router } = await import('./writing.js');

let server: Server;
let base: string;
beforeAll(() => {
  const app = express();
  app.use(express.json());
  app.use('/api/generate', router);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/generate`;
});
afterAll(() => { server.close(); });
beforeEach(() => { asked.length = 0; });
const post = async (route: string, body: object) => {
  const res = await fetch(`${base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

it('writes a song from a description, and keeps an unknown language unknown', async () => {
  answer = { status: 200, body: { data: { caption: 'soul', lyrics: 'la', bpm: 90 } } };
  expect((await post('create-sample', { query: 'a soul song' })).body).toMatchObject({ caption: 'soul', lyrics: 'la', bpm: 90, vocalLanguage: '' });
  expect(asked[0]).toMatchObject({ route: '/v1/create_sample_from_query', body: { query: 'a soul song', instrumental: false } });
  expect(asked[0].body.param_obj).toEqual({});
  await post('create-sample', { query: 'soul', bpm: 84, duration: 120, keyScale: 'A minor', timeSignature: '3', vocalLanguage: 'fr' });
  expect(asked[1].body).toMatchObject({ vocal_language: 'fr', param_obj: { bpm: 84, duration: 120, key: 'A minor', time_signature: '3' } });
  expect(asked[0].body).not.toHaveProperty('top_k');
  await post('create-sample', { query: 'soul', lmTopK: 40, lmTopP: 0.9 });
  expect(asked[2].body).toMatchObject({ top_k: 40, top_p: 0.9 }); // the page sent them, and they stopped here
  expect((await post('create-sample', {})).status).toBe(400);
  answer = { status: 500, body: 'no' };
  expect((await post('create-sample', { query: 'x' })).status).toBe(500);
});

it('improves a style and lyrics, keeping what the engine does not give', async () => {
  answer = { status: 200, body: { data: { caption: 'warm soul' } } };
  expect((await post('format', { caption: 'soul', lyrics: 'la', bpm: 80, keyScale: 'C major' })).body)
    .toMatchObject({ caption: 'warm soul', lyrics: 'la', bpm: 80, key_scale: 'C major', vocal_language: 'unknown' });
  expect(asked[0].route).toBe('/format_input');
  expect(asked[0].body.param_obj).toEqual({ bpm: 80, key: 'C major' }); // they were prepared and not sent
  await post('format', { caption: 'soul', duration: 120, timeSignature: '3', vocalLanguage: 'fr', topK: 40, topP: 0.9 });
  expect(asked[1].body).toMatchObject({ top_k: 40, top_p: 0.9 });
  expect(asked[1].body.param_obj).toEqual({ duration: 120, time_signature: '3', language: 'fr' });
  expect((await post('format', {})).status).toBe(400);
});

it('gives an example description', async () => {
  answer = { status: 200, body: { data: { prompt: 'x' } } };
  expect(typeof (await (await fetch(`${base}/random-description`)).json()).description).toBe('string');
});

// A second Python used to load another language model on the card, without a time limit and beside the songs.
it('a Format the engine cannot do is told, and nothing else is started', async () => {
  answer = { status: 503, body: { detail: 'LLM not initialized' } };
  const refused = await post('format', { lyrics: 'la' });
  expect(refused.status).toBe(500);
  expect(refused.body.error).toContain('LLM not initialized');
  expect(started).not.toHaveBeenCalled();
});

it.each(['format', 'create-sample'])('%s: an engine that is down is said in words', async (route) => {
  answer = null;
  expect((await post(route, { caption: 'soul', query: 'soul' })).body.error).toMatch(/engine is not reachable/);
});
