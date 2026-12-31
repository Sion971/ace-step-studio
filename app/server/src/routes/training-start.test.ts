// @vitest-environment node
// A training stops the engine: it must not start under a song, an analysis or a dataset being prepared.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, statfsSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import express from 'express';

vi.mock('fs', async (orig) => { const fs = await orig<typeof import('fs')>(); return { ...fs, statfsSync: vi.fn(fs.statfsSync) }; });
const runner = vi.hoisted(() => ({ isRunning: vi.fn(() => false), start: vi.fn(), onFinish: vi.fn(), buildArgs: vi.fn(() => ['fixed']) }));
const pipeline = vi.hoisted(() => ({ stopForTraining: vi.fn(async () => {}), start: vi.fn(async () => {}) }));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_q: unknown, _s: unknown, next: () => void) => next() }));
vi.mock('../services/training-runner.js', () => ({ trainingRunner: runner }));
vi.mock('../services/pipeline-manager.js', () => ({ pipelineManager: pipeline }));
vi.mock('../services/benchmark-instance.js', () => ({ benchmarkRunner: { isRunning: () => false } }));
vi.mock('../services/acestep.js', () => ({ resolvePythonPath: () => 'python' }));
vi.mock('../services/training-info.js', () => ({ recordTrainingStart: () => {} }));
const cover = vi.hoisted(() => ({ shutdown: vi.fn() }));
vi.mock('../services/ai-cover.js', () => ({ aiCover: cover }));

const { default: router } = await import('./training.js');
const { work } = await import('../services/work.js');

let server: Server;
let base = '';
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/training', router);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/training/start`;
});
afterAll(() => { server.close(); });
afterEach(() => { vi.clearAllMocks(); });
const start = (params: object = {}) => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) });

describe('POST /api/training/start', () => {
  it.each(['song', 'engine'] as const)('is refused while the engine works (%s), which goes on', async (name) => {
    const held = work.begin(name);
    const res = await start();
    held.end();
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).code).toBe('engine_working');
    expect(pipeline.stopForTraining).not.toHaveBeenCalled();
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('is refused when the disk has no room for its checkpoints, and the engine goes on', async () => {
    vi.mocked(statfsSync).mockReturnValueOnce({ bavail: 1000, bsize: 1 } as never);
    const res = await start();
    expect(res.status).toBe(507);
    expect(await res.json()).toMatchObject({ code: 'disk_full', freeBytes: 1000 });
    expect(pipeline.stopForTraining).not.toHaveBeenCalled();
    expect(cover.shutdown).not.toHaveBeenCalled();
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('is refused when the checkpoint to resume from is not one of this kind, and the engine goes on', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'resume-'));
    const lora = path.join(dir, 'epoch_4');
    mkdirSync(lora);
    writeFileSync(path.join(lora, 'adapter_model.safetensors'), 'x');
    for (const params of [{ resumeCheckpoint: path.join(dir, 'none') }, { resumeCheckpoint: dir }, { resumeCheckpoint: lora, adapterType: 'lokr' }]) {
      const res = await start(params);
      expect([res.status, ((await res.json()) as any).code]).toEqual([400, 'resume_checkpoint']);
    }
    expect(pipeline.stopForTraining).not.toHaveBeenCalled();
    expect(runner.start).not.toHaveBeenCalled();
    expect((await start({ resumeCheckpoint: lora })).status).toBe(200);
    expect((await start({ resumeCheckpoint: path.join(lora, 'adapter_model.safetensors') })).status).toBe(200); // a file of it
    rmSync(dir, { recursive: true });
  });

  it('a second start sent while the first one stops the engine is refused, and stops nothing', async () => {
    let engineStopped!: () => void;
    pipeline.stopForTraining.mockImplementationOnce(() => new Promise<void>((resolve) => { engineStopped = resolve; }));
    const first = start();
    await vi.waitFor(() => expect(pipeline.stopForTraining).toHaveBeenCalledTimes(1));
    const second = await start();
    expect([second.status, ((await second.json()) as any).code]).toEqual([409, 'training_running']);
    engineStopped();
    expect((await first).status).toBe(200);
    expect(pipeline.stopForTraining).toHaveBeenCalledTimes(1);
    expect(runner.start).toHaveBeenCalledTimes(1);
    expect((await start()).status).toBe(200); // and the next one is free to start
  });

  it('waits for a separation that holds the card, frees the one of the AI cover, then starts', async () => {
    const stems = work.begin('stems', { card: true });
    const answer = start();
    await new Promise((r) => setTimeout(r, 300));
    expect(runner.start).not.toHaveBeenCalled();
    stems.end();
    expect((await answer).status).toBe(200);
    expect(cover.shutdown).toHaveBeenCalled();
    expect(runner.start).toHaveBeenCalledTimes(1);
  });
});
