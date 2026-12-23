// @vitest-environment node
// The engine only answers the Studio: every call carries the key drawn at this start.
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const src = path.resolve(__dirname, '..');
const seen: Array<{ url?: string; key?: string; type?: string }> = [];
const server = createServer((req: IncomingMessage, res) => {
  seen.push({ url: req.url, key: req.headers.authorization, type: req.headers['content-type'] });
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(req.url?.includes('/tasks/') ? { status: 'succeeded', result: { status: 'ok' } } : { task_id: 't' }));
});

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  vi.stubEnv('ACESTEP_API_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterAll(() => { vi.unstubAllEnvs(); server.close(); });

describe('the engine key', () => {
  it('goes with a quick call, a task and each question about it', async () => {
    const { engineFetch, ENGINE_KEY } = await import('./engine-door.js');
    const { callEngine, reloadEngine } = await import('./engine-service.js');
    expect(ENGINE_KEY).toMatch(/^[0-9a-f]{64}$/);
    await engineFetch('/v1/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    await callEngine('/v1/studio/service');
    await reloadEngine({ quantization: false }, 1);
    expect(seen.map((s) => s.url)).toEqual(['/v1/cancel', '/v1/studio/service', '/v1/studio/service', '/v1/studio/tasks/t']);
    expect(new Set(seen.map((s) => s.key))).toEqual(new Set([`Bearer ${ENGINE_KEY}`]));
    expect(seen[0].type).toBe('application/json');
  });

  it('is given to the engine by its environment, never on its command line', async () => {
    const { pipelineManager } = await import('./pipeline-manager.js');
    const { ENGINE_KEY } = await import('./engine-door.js');
    expect(pipelineManager.engineSpawnOptions().env?.ACESTEP_API_KEY).toBe(ENGINE_KEY);
    expect(readFileSync(path.join(src, 'services/pipeline-manager.ts'), 'utf-8')).not.toContain('--api-key');
  });

  it('is the one of the environment for an engine started elsewhere', async () => {
    vi.resetModules();
    vi.stubEnv('ACESTEP_API_KEY', 'mine');
    expect((await import('./engine-door.js')).ENGINE_KEY).toBe('mine');
  });

  it('no file calls the engine without it', () => {
    const files = readdirSync(src, { recursive: true, encoding: 'utf-8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('engine-door.ts'));
    const direct = files.filter((f) => /fetch(Impl)?\(`\$\{(config\.acestep\.apiUrl|apiUrl|ACESTEP_API(_URL)?)\}/.test(readFileSync(path.join(src, f), 'utf-8')));
    expect(direct).toEqual([]);
  });
});
