// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// What is under test: after a successful /switch-model, the LoRA is put back (or forgotten) by lora.ts, told whether the DiT
// changed, and the answer says what became of it, so that the interface can stop showing a LoRA the engine no longer has.
const dataDir = mkdtempSync(path.join(tmpdir(), 'lora-switch-'));

vi.mock('../db/pool.js', () => ({ pool: {} }));
vi.mock('../db/sqlite.js', () => ({ generateUUID: () => 'id' }));
vi.mock('../config/index.js', () => ({
  config: { acestep: { apiUrl: 'http://127.0.0.1:9' }, storage: {}, database: { path: path.join(dataDir, 'acestep.db') } },
}));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../middleware/training-busy.js', () => ({ blockWhileTraining: (_req: unknown, _res: unknown, next: () => void) => next() }));
const initCalls: Map<number, unknown>[] = [];
let initFails = false;
let initStatus = 'ok';
vi.mock('../services/gradio-client.js', () => ({
  getGradioClient: vi.fn(),
  resetGradioClient: vi.fn(),
  MAIN_MODEL_PATH_COMPONENT_ID: 46,
  callInitServiceWrapper: vi.fn(async (overrides: Map<number, unknown>) => {
    initCalls.push(new Map(overrides));
    if (initFails) throw new Error('engine said no');
    return initStatus;
  }),
}));
vi.mock('../services/pipeline-manager.js', () => ({
  pipelineManager: { pauseHealthCheck: vi.fn(), resumeHealthCheck: vi.fn(), on: vi.fn(), isReady: () => false },
}));
vi.mock('../services/acestep.js', () => ({
  generateMusicViaAPI: vi.fn(), getJobStatus: vi.fn(), getAudioStream: vi.fn(), discoverEndpoints: vi.fn(), checkSpaceHealth: vi.fn(), cleanupJob: vi.fn(),
  cancelJob: vi.fn(), cancelAllJobs: vi.fn(), getJobRawResponse: vi.fn(), downloadAudioToBuffer: vi.fn(), resolvePythonPath: vi.fn(() => 'python'),
}));
vi.mock('../services/storage/factory.js', () => ({ getStorageProvider: vi.fn() }));
vi.mock('../services/id3-tagger.js', () => ({ tagMp3Buffer: vi.fn(), fetchCoverImage: vi.fn(), updateMp3Cover: vi.fn() }));
vi.mock('../services/cover-jobs.js', () => ({ startCoverGen: vi.fn(), consumeCoverState: vi.fn(), getCoverState: vi.fn() }));

const reapply = vi.fn(async (_ditChanged: boolean) => 'reloaded');
vi.mock('./lora.js', () => ({ reapplyLoraAfterReload: (ditChanged: boolean) => reapply(ditChanged) }));

const { default: router, getActiveLoadedModel } = await import('./generate.js');

describe('/switch-model and the LoRA', () => {
  let server: Server;
  let base: string;
  const sw = async (body: object) => {
    const response = await fetch(`${base}/switch-model`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/generate', router);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/generate`;
  });
  afterAll(() => { server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  beforeEach(() => { initCalls.length = 0; initFails = false; initStatus = 'ok'; reapply.mockClear(); });
  afterEach(() => vi.clearAllMocks());

  it('puts the LoRA back after a language model or VAE change, the DiT staying the same, and says so', async () => {
    const { status, body } = await sw({ model: getActiveLoadedModel(), lmModel: 'acestep-5Hz-lm-0.6B', vae: 'official' });
    expect(status).toBe(200);
    expect(reapply).toHaveBeenCalledWith(false);
    expect(body.lora).toBe('reloaded');
  });

  it('tells lora.ts that the DiT changed', async () => {
    reapply.mockResolvedValueOnce('cleared');
    const other = getActiveLoadedModel() === 'acestep-v15-turbo' ? 'acestep-v15-xl-turbo-bf16' : 'acestep-v15-turbo';
    const { body } = await sw({ model: other });
    expect(reapply).toHaveBeenCalledWith(true);
    expect(body.lora).toBe('cleared');
  });

  it('leaves the LoRA alone when the engine refused the reload', async () => {
    initFails = true;
    expect((await sw({ model: getActiveLoadedModel(), lmModel: 'acestep-5Hz-lm-0.6B' })).status).toBe(500);
    expect(reapply).not.toHaveBeenCalled();
  });
});
