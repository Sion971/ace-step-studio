// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Same replacements as models-list.test.ts: what is under test is only what /limits answers.
vi.mock('../config/index.js', () => ({ config: { acestep: { apiUrl: 'http://127.0.0.1:9' }, storage: {} } }));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() }));

let limits: { withLm: number; withoutLm: number; songsWithLm: number; songsWithoutLm: number } | null = null;
vi.mock('../services/pipeline-manager.js', () => ({
  pipelineManager: { getLimits: () => limits, onRestart: () => {}, pauseHealthCheck: () => {}, resumeHealthCheck: () => {} },
}));

const { default: router } = await import('./machine.js');

describe('GET /api/generate/limits', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    const app = express();
    app.use('/api/generate', router);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/generate`;
  });
  afterAll(() => { server.close(); });

  it('answers 503 until the engine has reported its limits', async () => {
    limits = null;
    expect((await fetch(`${base}/limits`)).status).toBe(503);
  });

  it("relays the engine's own limits", async () => {
    limits = { withLm: 480, withoutLm: 600, songsWithLm: 2, songsWithoutLm: 4 };
    const res = await fetch(`${base}/limits`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ max_duration_with_lm: 480, max_duration_without_lm: 600, max_songs_with_lm: 2, max_songs_without_lm: 4 });
  });
});
