// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// The engine and the authentication are replaced: what is under test is what the route does with the engine's ANSWER.
const loadLora = vi.fn();
const unload = vi.fn(async () => '✅ LoRA unloaded');
const setScale = vi.fn(async (_scale: number) => 'ok');
const reloadEngine = vi.fn(async (_changes: object) => '✅ loaded');
const readEngineSettings = vi.fn(async () => ({ quantization: true }));
vi.mock('../services/engine-service.js', () => ({
  engineLora: { load: loadLora, unload, setScale, setEnabled: vi.fn(async () => 'ok') },
  reloadEngine, readEngineSettings,
}));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() }));

const { default: router } = await import('./lora.js');
const { work } = await import('../services/work.js');
const { loaded } = await import('../services/loaded-models.js');

describe('POST /api/lora/load: what the engine answered', () => {
  let server: Server;
  let base: string;

  beforeEach(async () => {
    vi.stubEnv('HW_MODE', 'gpu'); // the machine running the tests may itself be a small-card install
    loadLora.mockReset();
    reloadEngine.mockClear();
    readEngineSettings.mockClear();
    const app = express();
    app.use(express.json());
    app.use('/api/lora', router);
    await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/lora`;
    await fetch(`${base}/unload`, { method: 'POST' }); // start every test from "nothing loaded"
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  });

  const load = async (lora_path: unknown, engineAnswer?: unknown) => {
    if (engineAnswer !== undefined) loadLora.mockResolvedValueOnce(engineAnswer);
    const response = await fetch(`${base}/load`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lora_path }) });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const state = async () => (await (await fetch(`${base}/status`)).json()) as { loaded: boolean; path: string };

  const post = async (route: string, body: object) => {
    const r = await fetch(`${base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };

  it('gives the engine the strength shown, which it forgets at each load (it starts at 1)', async () => {
    setScale.mockClear();
    loadLora.mockResolvedValue('✅ loaded');
    expect((await post('load', { lora_path: './lora_output/a', scale: 0.5 })).body).toMatchObject({ loaded: true, scale: 0.5 });
    expect(setScale.mock.calls).toEqual([[0.5]]);
    expect(await state()).toMatchObject({ loaded: true, scale: 0.5 });
    setScale.mockResolvedValueOnce('❌ no such adapter'); // what plays is then said as it is
    expect((await post('load', { lora_path: './lora_output/a', scale: 0.4 })).body).toMatchObject({ loaded: true, scale: 1 });
    expect((await post('load', { lora_path: './lora_output/a', scale: 7 })).status).toBe(400);
  });

  it('changes nothing in the engine while a song is waiting or being made', async () => {
    loadLora.mockResolvedValue('✅ loaded');
    await post('load', { lora_path: './lora_output/a' });
    loadLora.mockClear(); unload.mockClear(); setScale.mockClear();
    const song = work.begin('song');
    for (const [route, body] of [['load', { lora_path: './lora_output/b' }], ['unload', {}], ['toggle', { enabled: false }], ['scale', { scale: 0.2 }], ['toggle-quantization', { enabled: true }]] as const) {
      expect(await post(route, body), route).toMatchObject({ status: 409, body: { code: 'song_running' } });
    }
    expect([loadLora, unload, setScale, reloadEngine].flatMap((f) => f.mock.calls)).toEqual([]);
    expect(await state()).toMatchObject({ loaded: true, path: './lora_output/a' });
    song.end();
    expect((await post('unload', {})).status).toBe(200);
  });

  it('loads a LoRA in small-card mode like anywhere else: the engine adds it to each block as it passes through the card', async () => {
    vi.stubEnv('HW_MODE', 'stream');
    loadLora.mockClear();
    const { status } = await load('./lora_output/final', '✅ LoRA \'final\' loaded from ./lora_output/final');
    expect(status).toBe(200);
    expect(loadLora).toHaveBeenCalledWith('./lora_output/final');
    expect(await state()).toMatchObject({ loaded: true, small_gpu: true });
  });

  it('reports quantization as off in small-card mode, without asking the engine, and refuses to switch it', async () => {
    vi.stubEnv('HW_MODE', 'stream');
    const status = await (await fetch(`${base}/quantization-status`)).json();
    expect(status).toEqual({ quantization_enabled: false, small_gpu: true });
    const toggle = await fetch(`${base}/toggle-quantization`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
    expect(toggle.status).toBe(409);
    expect(((await toggle.json()) as { code: string }).code).toBe('small_gpu');
    expect(readEngineSettings).not.toHaveBeenCalled();
    expect(reloadEngine).not.toHaveBeenCalled();
  });

  const toggleQuantization = (enabled: boolean) =>
    fetch(`${base}/toggle-quantization`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });

  it('reads the quantization the engine runs with, and names only the model in use beside it when it switches it', async () => {
    expect(await (await fetch(`${base}/quantization-status`)).json()).toEqual({ quantization_enabled: true });
    expect((await toggleQuantization(false)).status).toBe(200);
    expect(reloadEngine).toHaveBeenCalledWith({ config_path: loaded.dit, quantization: false });
  });

  it('says what the engine really did: no quantization without its library, whatever was asked', async () => {
    readEngineSettings.mockResolvedValueOnce({ quantization: false });
    expect(await (await toggleQuantization(true)).json()).toMatchObject({ quantization_enabled: false });
  });

  it('reports a quantization change the engine refused (it was taken for done)', async () => {
    reloadEngine.mockRejectedValueOnce(new Error('Error initializing model: boom'));
    const refused = await toggleQuantization(true);
    expect(refused.status).toBe(500);
    expect(((await refused.json()) as { error: string }).error).toContain('boom');
  });

  it('says small_gpu is false in the other modes', async () => {
    expect(await state()).toMatchObject({ small_gpu: false });
    vi.stubEnv('HW_MODE', 'cpu');
    expect(await state()).toMatchObject({ small_gpu: false });
  });

  it('records a LoRA as loaded when the engine says it loaded it', async () => {
    const { status, body } = await load('./lora_output/final', '✅ LoRA loaded from ./lora_output/final');
    expect(status).toBe(200);
    expect(body).toMatchObject({ loaded: true, lora_path: './lora_output/final' });
    expect(await state()).toMatchObject({ loaded: true, path: './lora_output/final' });
    expect(loadLora).toHaveBeenLastCalledWith('./lora_output/final');
  });

  it('does NOT record it as loaded when the engine refused, and says why', async () => {
    const { status, body } = await load('./lora_output/final', '❌ Failed to load LoRA: size mismatch for lora_A');
    expect(status).toBe(422);
    expect(body).toEqual({ error: 'Failed to load LoRA: size mismatch for lora_A', code: 'lora_load_failed' });
    expect(await state()).toMatchObject({ loaded: false, path: '' });
  });

  it('explains a folder name with a dot instead of passing on a message that says nothing', async () => {
    const { status, body } = await load('./lora_output/lo_fi-acestep1.5-v1', `❌ Failed to load LoRA: 'module name can\\'t contain ".", got: lo_fi-acestep1.5-v1'`);
    expect(status).toBe(422);
    expect(body.code).toBe('invalid_adapter_name');
    expect(body.error).toContain('Rename the folder to "lo_fi-acestep1_5-v1"');
    expect((await state()).loaded).toBe(false);
  });

  it('keeps a LoRA that was already loaded when a second one is refused', async () => {
    await load('./lora_output/first', '✅ loaded');
    await load('./lora_output/second', '❌ Failed to load LoRA: boom');
    expect(await state()).toMatchObject({ loaded: true, path: './lora_output/first' });
  });

  it('is unchanged for the cases that were already handled', async () => {
    expect((await load(undefined)).status).toBe(400);
    expect((await load(42)).status).toBe(400);
    loadLora.mockRejectedValueOnce(new Error('engine is not running'));
    const down = await load('./lora_output/final');
    expect(down.status).toBe(500);
    expect(down.body.error).toBe('engine is not running');
    expect((await load('./lora_output/final', undefined as never)).status).toBeGreaterThanOrEqual(200);
  });

  it('takes an answer it does not understand for a success, as before: no failure is invented', async () => {
    const { status, body } = await load('./lora_output/final', 'ok');
    expect(status).toBe(200);
    expect(body.loaded).toBe(true);
  });
});

it('an engine that is down is said in words, not "fetch failed"', async () => {
  vi.stubEnv('HW_MODE', 'gpu');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const down = async () => { throw new TypeError('fetch failed'); };
  loadLora.mockImplementation(down);
  const app = express();
  app.use(express.json());
  app.use('/api/lora', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/lora/load`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lora_path: './lora_output/final' }) });
  expect((await r.json()).error).toMatch(/engine is not reachable/);
  server.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
