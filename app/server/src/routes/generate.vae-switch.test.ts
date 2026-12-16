// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// What is under test: /switch-model sends the kept or requested VAE to the engine every time (component 50 of
// init_service_wrapper), refuses an unknown one, and keeps a new choice only once the engine took it.
const dataDir = mkdtempSync(path.join(tmpdir(), 'vae-route-'));
const choiceFile = path.join(dataDir, 'engine-vae.txt');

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

const { default: router } = await import('./generate.js');

describe('/switch-model and the VAE', () => {
  let server: Server;
  let base: string;
  const kept = () => (existsSync(choiceFile) ? readFileSync(choiceFile, 'utf8').trim() : 'none');
  const sw = (body: object) =>
    fetch(`${base}/switch-model`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/generate', router);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/generate`;
  });
  afterAll(() => { server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  beforeEach(() => { initCalls.length = 0; initFails = false; initStatus = 'ok'; rmSync(choiceFile, { force: true }); });
  afterEach(() => vi.clearAllMocks());

  it('sends the official VAE when nothing was chosen', async () => {
    expect((await sw({ model: 'acestep-v15-turbo' })).status).toBe(200);
    expect(initCalls[0].get(50)).toBe('official');
  });

  it('sends ScragVAE, keeps it, and keeps sending it on a later switch without vae', async () => {
    expect((await sw({ model: 'acestep-v15-turbo', vae: 'scragvae' })).status).toBe(200);
    expect(initCalls[0].get(50)).toBe('scragvae');
    expect(kept()).toBe('scragvae');
    await sw({ model: 'acestep-v15-xl-turbo-bf16' });
    expect(initCalls[1].get(50)).toBe('scragvae');
  });

  it('refuses an unknown VAE and keeps nothing', async () => {
    expect((await sw({ model: 'acestep-v15-turbo', vae: '../x' })).status).toBe(400);
    expect(initCalls).toHaveLength(0);
    expect(kept()).toBe('none');
  });

  it('does not keep a VAE the engine refused', async () => {
    initFails = true;
    expect((await sw({ model: 'acestep-v15-turbo', vae: 'scragvae' })).status).toBe(500);
    expect(kept()).toBe('none');
  });

  it('takes an engine that answers with an error (it does not throw) for a failed switch, and keeps nothing', async () => {
    initStatus = "ERROR: Failed to download VAE variant 'scragvae': offline";
    const res = await sw({ model: 'acestep-v15-turbo', vae: 'scragvae' });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toContain('Failed to download VAE');
    expect(kept()).toBe('none');
    initStatus = 'Error initializing model: boom';
    expect((await sw({ model: 'acestep-v15-turbo' })).status).toBe(500);
  });

  it('reports the VAE in use in /model-status', async () => {
    await sw({ model: 'acestep-v15-turbo', vae: 'scragvae' });
    const status = (await (await fetch(`${base}/model-status`)).json()) as { activeVae?: string };
    expect(status.activeVae).toBe('scragvae');
  });
});
