// @vitest-environment node
import type { Request, Response, NextFunction } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

const db = vi.hoisted(() => ({ stored: null as string | null }));
vi.mock('../db/pool.js', () => ({ pool: { query: vi.fn(async () => ({ rows: [{ settings: db.stored }] })) } }));
vi.mock('../middleware/auth.js', () => ({
  authMiddleware: (req: Request, _res: Response, next: NextFunction) => { (req as unknown as { user: { id: string } }).user = { id: 'u1' }; next(); },
}));
const { default: router } = await import('./settings.js');

describe('GET /api/settings', () => {
  let server: Server;
  beforeAll(async () => { const app = express(); app.use(router); await new Promise<void>(done => { server = app.listen(0, done); }); });
  afterAll(() => { server.close(); });
  beforeEach(() => { db.stored = null; });
  const get = async () => await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)).json() as Record<string, unknown>;

  it('leaves the settings the model decides out until the user has some: the benchmark ran a Turbo at 12 steps', async () => {
    const fresh = await get();
    for (const key of ['inferenceSteps', 'guidanceScale', 'shift', 'useAdg', 'samplerMode', 'schedulerType']) expect(fresh).not.toHaveProperty(key);
    expect(fresh.audioFormat).toBe('mp3');
  });
  it('gives back what was saved', async () => {
    db.stored = JSON.stringify({ inferenceSteps: 24, guidanceScale: 5 });
    expect(await get()).toMatchObject({ inferenceSteps: 24, guidanceScale: 5, audioFormat: 'mp3' });
  });
});
