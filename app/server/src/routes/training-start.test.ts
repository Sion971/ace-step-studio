// @vitest-environment node
// A training stops the engine: it must not start under a song, an analysis or a dataset being prepared.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { statfsSync } from 'fs';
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
const start = () => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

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
