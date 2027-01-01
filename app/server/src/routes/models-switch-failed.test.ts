// @vitest-environment node
// A model that could not be loaded leaves the engine without any: the menu said that the former one was still there, so picking it did
// nothing and every song failed (2026-12-30).
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(tmpdir(), 'switch-failed-'));
const asked: Record<string, unknown>[] = [];
let running: string | null | undefined; // undefined: the engine does not answer
let fails = false;
let lm: string | null = null; // the language model the engine has
let engineSays = 'ok';
let stopped: string | null = null;
vi.mock('../config/index.js', () => ({ config: { acestep: { apiUrl: 'http://127.0.0.1:9' }, storage: {}, database: { path: path.join(dataDir, 'acestep.db') } } }));
const pass = (_req: unknown, _res: unknown, next: () => void) => next();
vi.mock('../middleware/auth.js', () => ({ authMiddleware: pass }));
vi.mock('../middleware/training-busy.js', () => ({ blockWhileTraining: pass }));
vi.mock('../services/engine-service.js', () => ({
  reloadEngine: async (changes: Record<string, unknown>) => { asked.push(changes); if (fails) throw new Error('CUDA out of memory'); running = String(changes.config_path); return engineSays; },
}));
vi.mock('../services/engine-door.js', () => ({
  engineFetch: async (route: string) => {
    if (running === undefined) throw new Error('down');
    return Response.json({ data: route === '/health' ? { dit_model: running, lm_model: lm } : { models: running ? [{ name: running }] : [] } });
  },
}));
vi.mock('../services/pipeline-manager.js', () => ({ pipelineManager: { pauseHealthCheck: vi.fn(), resumeHealthCheck: vi.fn(), onRestart: vi.fn(), stoppedFor: () => stopped } }));
vi.mock('../services/lora-state.js', () => ({ reapplyLoraAfterReload: async () => null }));
const { default: router } = await import('./models.js');
const { loaded } = await import('../services/loaded-models.js');

let server: Server;
let base = '';
beforeAll(async () => {
  for (const m of ['log', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  const app = express();
  app.use(express.json(), router);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); rmSync(dataDir, { recursive: true, force: true }); vi.restoreAllMocks(); });
const OLD = 'acestep-v15-turbo';
const BIG = 'acestep-v15-xl-sft';
beforeEach(() => { asked.length = 0; fails = false; running = OLD; loaded.dit = OLD; lm = null; engineSays = 'ok'; });
const choose = (model: string) => fetch(`${base}/switch-model`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }) });
const active = async () => ((await (await fetch(`${base}/models`)).json()) as { models: { name: string; is_active: boolean }[] }).models.filter((m) => m.is_active).map((m) => m.name);
const status = async () => (await fetch(`${base}/model-status`)).json() as Promise<{ state: string; activeModel: string; activeLmModel: string }>;

it('no model is shown as running once the engine has none, and the former one can be loaded again', async () => {
  fails = true; running = null;
  expect((await choose(BIG)).status).toBe(500);
  expect(await active()).toEqual([]);
  expect((await status()).activeModel).toBe('');
  fails = false;
  expect((await choose(OLD)).status).toBe(200);
  expect(await active()).toEqual([OLD]);
});

it('a change refused before the former model left: it is still the one that runs, and the page goes back to it', async () => {
  fails = true;
  await choose(BIG);
  expect(await active()).toEqual([OLD]);
  expect(await status()).toMatchObject({ state: 'ready', activeModel: OLD });
});

it('an engine that lost its model says so; one that does not answer changes nothing', async () => {
  running = undefined;
  expect((await status()).activeModel).toBe(OLD);
  running = null;
  expect((await status()).activeModel).toBe('');
});

it('says why no engine runs: the page showed a start without end', async () => {
  running = undefined;
  stopped = 'failed';
  expect(await status()).toMatchObject({ connected: false, stopped: 'failed' });
  running = OLD; // it answers after all
  expect(await status()).not.toHaveProperty('stopped');
  stopped = null;
});

it('a language model that did not load: the reason, and the one the engine really has', async () => {
  const ask = async (body: object) => {
    const res = await fetch(`${base}/switch-model`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() as { error?: string; lmError?: string } };
  };
  loaded.lm = 'acestep-5Hz-lm-0.6B';
  engineSays = '✅ DiT kept\n❌ Error initializing 5Hz LM: header too large\n\nTraceback:\n  File "x"\n📊 GPU Config';
  const damaged = await ask({ model: OLD, lmModel: 'acestep-5Hz-lm-1.7B' });
  expect(damaged.status).toBe(500);
  expect(damaged.body.error).toContain('acestep-5Hz-lm-1.7B did not load: header too large');
  expect(damaged.body.error).not.toContain('Traceback');
  expect(await status()).toMatchObject({ state: 'ready', activeModel: OLD, activeLmModel: '' });

  lm = 'acestep-5Hz-lm-0.6B';
  engineSays = '✅ DiT kept\n❌ 5Hz LM model not found at /x';
  expect((await ask({ model: OLD, lmModel: 'acestep-5Hz-lm-1.7B' })).status).toBe(500);
  expect((await status()).activeLmModel).toBe('acestep-5Hz-lm-0.6B');

  // The music model alone was asked for, and is there.
  const other = await ask({ model: BIG });
  expect([other.status, other.body.lmError]).toEqual([200, '5Hz LM model not found at /x']);
  expect(loaded.dit).toBe(BIG);
});

it('refuses a name it does not know, without touching the engine or its watch', async () => {
  const { pipelineManager } = await import('../services/pipeline-manager.js');
  vi.mocked(pipelineManager.pauseHealthCheck).mockClear();
  const ask = async (body: unknown) => (await fetch(`${base}/switch-model`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
  for (const body of [{ model: 5 }, { model: ['a'] }, { model: {} }, { model: 'no-such-model' }, { model: '../x' }, { model: 'constructor' },
    { model: OLD, lmModel: 7 }, { model: OLD, lmModel: '../x' }, { model: OLD, lmBackend: 'x' }]) expect(await ask(body), JSON.stringify(body)).toBe(400);
  expect(pipelineManager.pauseHealthCheck).not.toHaveBeenCalled();
  expect(await ask({ model: OLD, lmModel: 'acestep-5Hz-lm-1.7B', lmBackend: 'pt' })).toBe(200);
});
