// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'bench-route-'));
const started: unknown[] = [];
const engine = { healthy: true, busy: false, hold: Promise.resolve() };
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../services/training-runner.js', () => ({ trainingRunner: { isRunning: () => false } }));
vi.mock('../services/gpu-stats.js', () => ({ readGpuStats: async () => ({ gpu: 'RTX 5060', vram_total: 7.6 }), readVramUsedMib: async () => 1000 }));
vi.mock('../services/loaded-models.js', () => ({ loaded: { dit: 'acestep-v15-turbo', lm: '', lmBackend: '' } }));
vi.mock('../services/vae-choice.js', () => ({ readVaeChoice: () => 'scragvae' }));
vi.mock('../services/acestep.js', () => ({ checkSpaceHealth: async () => engine.healthy, hasUnfinishedGeneration: () => engine.busy }));
vi.mock('../services/model-switch.js', () => ({ isModelSwitching: () => false }));
vi.mock('../services/benchmark-instance.js', async () => {
  const { BenchmarkRunner: Runner } = await vi.importActual<typeof import('../services/benchmark.js')>('../services/benchmark.js');
  const runner = new Runner({
    dir, now: () => Date.now(), sleep: async () => {}, pollMs: 0, songTimeoutMs: 1000,
    generate: async (p) => { started.push(p); return { jobId: 'j' }; },
    status: async () => { await engine.hold; return { status: 'succeeded', result: { audioUrls: [], duration: 30 } }; },
    cleanup: () => {}, interrupt: async () => {}, removeAudio: async () => {}, readVramMib: async () => 1000,
    engineIdle: async () => true, removeJobFiles: async () => {},
  });
  return { benchmarkRunner: runner };
});

const { default: router } = await import('./benchmark.js');
const { benchmarkRunner } = await import('../services/benchmark-instance.js');

const report = {
  id: 'ref1', version: '0.1.2', device: { gpu: { name: 'NVIDIA GeForce RTX 5060', total_mib: 7759 } },
  suite: { samples: [{ id: '01', language: 'en', kind: 'vocal', seed: 1, caption: 'c', lyrics: 'l' }] },
  rows: [{ precision: 'MXFP8', mode: 'stream', memory: { peak_device_used_mib: 7326 }, samples: [{ id: '01', status: 'ok', audio_seconds: 190, generation_seconds: 100 }], summary: {} }],
};
const settings = { inferenceSteps: 8, guidanceScale: 0, shift: 3, useAdg: false, thinking: true };

describe('/api/benchmark', () => {
  let server: Server;
  let base: string;
  const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  beforeAll(async () => {
    const app = express();
    app.use('/api/benchmark', router);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/benchmark`;
  });
  afterAll(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  beforeEach(() => { started.length = 0; engine.healthy = true; engine.busy = false; });

  it('says that no model is loaded, instead of naming one', async () => {
    const { loaded } = await import('../services/loaded-models.js');
    loaded.dit = '';
    try {
      const r = await post('/run', { settings, model: 'acestep-v15-turbo' });
      expect([r.status, (await r.json() as { error: string }).error]).toEqual([409, expect.stringContaining('no model')]);
    } finally { loaded.dit = 'acestep-v15-turbo'; }
  });

  it('deletes a past run, the last one included, and not the one under way', async () => {
    let release = () => {};
    engine.hold = new Promise((resolve) => { release = resolve; });
    const { run, done } = benchmarkRunner.start({ songs: benchmarkRunner.suite().slice(0, 1), settings, model: 'm', vae: 'official', lm: null, card: null });
    const remove = (id: string) => fetch(`${base}/runs/${id}`, { method: 'DELETE' });
    expect((await remove(run.id)).status).toBe(409);
    release();
    await done;
    expect((await remove(run.id)).status).toBe(200);
    const state = await (await fetch(base)).json() as { current: unknown; runs: { id: string }[] };
    expect(state.current).toBeNull();
    expect(state.runs.some((r) => r.id === run.id)).toBe(false);
    for (const id of [run.id, 'reference', '..%2Freference']) expect((await remove(id)).status, id).toBe(404);
  });

  it('stops the run, and says in its state whether a stop is under way', async () => {
    const stop = vi.spyOn(benchmarkRunner, 'stop');
    expect((await fetch(`${base}/stop`, { method: 'POST' })).status).toBe(200);
    expect(stop).toHaveBeenCalledOnce();
    stop.mockRestore();
    expect(await (await fetch(base)).json()).toMatchObject({ running: false, stopping: false });
  });

  it('refuses a file that is not an ACE Music report, and keeps the reference it had', async () => {
    expect((await post('/reference', { fileName: 'a.json', report })).status).toBe(200);
    const res = await post('/reference', { fileName: 'b.json', report: { hello: 1 } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('not_acemusic');
    expect(benchmarkRunner.reference()?.id).toBe('ref1');
  });

  it('plays the songs of the reference with the model and VAE in use, and lists the run', async () => {
    const res = await post('/run', { model: 'acestep-v15-turbo', settings });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(benchmarkRunner.isRunning()).toBe(false));
    expect(started).toHaveLength(1);
    const state = (await (await fetch(base)).json()) as { runs: { model: string; vae: string }[]; reference: { id: string }; suite: { id: string }[] };
    expect(state.runs[0]).toMatchObject({ model: 'acestep-v15-turbo', vae: 'scragvae' });
    expect(state.reference.id).toBe('ref1');
    expect(state.suite.map((s) => s.id)).toEqual(['01']);
  });

  it('refuses a run built for another model than the one the engine has', async () => {
    const res = await post('/run', { model: 'acestep-v15-xl-merge-sft-turbo', settings });
    expect(res.status).toBe(409);
    expect(started).toHaveLength(0);
  });

  it('refuses settings that are not numbers', async () => {
    expect((await post('/run', { model: 'acestep-v15-turbo', settings: { inferenceSteps: 'x' } })).status).toBe(400);
  });

  it('plays only the songs asked for', async () => {
    expect((await post('/run', { model: 'acestep-v15-turbo', settings, songIds: ['99'] })).status).toBe(400);
  });

  it('refuses a run while the engine is not reachable', async () => {
    engine.healthy = false;
    const res = await post('/run', { model: 'acestep-v15-turbo', settings });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('engine_down');
    expect(started).toHaveLength(0);
  });

  it('refuses a run while a generation is still queued or running (its time would count)', async () => {
    engine.busy = true;
    const res = await post('/run', { model: 'acestep-v15-turbo', settings });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('engine_busy');
  });

  it('keeps the language model the page says is in use', async () => {
    await post('/run', { model: 'acestep-v15-turbo', settings, lm: { model: 'acestep-5Hz-lm-0.6B', backend: 'vllm' } });
    await vi.waitFor(() => expect(benchmarkRunner.isRunning()).toBe(false));
    expect(benchmarkRunner.current()?.lm).toEqual({ model: 'acestep-5Hz-lm-0.6B', backend: 'vllm' });
  });

  it('refuses a number of passes out of 1 to 5', async () => {
    expect((await post('/run', { model: 'acestep-v15-turbo', settings, repeats: 0 })).status).toBe(400);
    expect((await post('/run', { model: 'acestep-v15-turbo', settings, repeats: 9 })).status).toBe(400);
  });
});
