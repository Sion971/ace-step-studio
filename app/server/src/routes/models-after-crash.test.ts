// @vitest-environment node
// After a crash the engine starts with the launch model: the page only follows it once the state says "ready", and it stayed "idle".
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const hooks = vi.hoisted(() => ({ restart: [] as Array<() => void>, health: null as object | null }));
vi.mock('../services/pipeline-manager.js', () => ({
  pipelineManager: { onRestart: (cb: () => void) => { hooks.restart.push(cb); }, stoppedFor: () => null, pauseHealthCheck: vi.fn(), resumeHealthCheck: vi.fn() },
}));
vi.mock('../services/engine-door.js', () => ({
  engineFetch: async () => { if (!hooks.health) throw new Error('down'); return Response.json({ data: hooks.health }); },
}));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_q: unknown, _s: unknown, next: () => void) => next() }));
const { default: router } = await import('./models.js');

let server: Server;
beforeAll(async () => {
  server = express().use(router).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
});
afterAll(() => { server.close(); });
const status = async () => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/model-status`)).json();

it('says which model runs once the engine is back', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await vi.waitFor(() => expect(hooks.restart.length).toBeGreaterThan(0));
  hooks.restart.forEach((cb) => cb());
  expect(await status()).toMatchObject({ state: 'idle', connected: false });
  hooks.health = { dit_model: null };
  expect(await status()).toMatchObject({ state: 'idle', connected: true });
  hooks.health = { dit_model: 'acestep-v15-turbo' };
  expect(await status()).toMatchObject({ state: 'ready', model: 'acestep-v15-turbo', activeModel: 'acestep-v15-turbo', connected: true });
});
