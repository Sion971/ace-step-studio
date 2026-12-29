// @vitest-environment node
import { mkdirSync, mkdtempSync, statfsSync, writeFileSync } from 'fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const engine = mkdtempSync(path.join(os.tmpdir(), 'tools-'));
process.env.ACESTEP_PATH = engine;
process.env.PYTHON_PATH = process.execPath; // node cannot read the Python script: the tool starts, and fails
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_q: unknown, _s: unknown, next: () => void) => next() }));

vi.mock('fs', async (orig) => { const fs = await orig<typeof import('fs')>(); return { ...fs, statfsSync: vi.fn(fs.statfsSync) }; });

let server: http.Server;
let base = '';
const post = async (url: string, body: object = {}) => {
  const r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { code: r.status, body: await r.json() as any };
};
const get = async (url: string) => (await fetch(base + url)).json() as any;

beforeAll(async () => {
  const lora = path.join(engine, 'lora_output', 'my-voice');
  mkdirSync(lora, { recursive: true });
  writeFileSync(path.join(lora, 'adapter_config.json'), '{}');
  writeFileSync(path.join(lora, 'adapter_model.safetensors'), Buffer.alloc(2 * 1024 * 1024));
  mkdirSync(path.join(engine, 'lora_output', 'checkpoints'));
  const app = express();
  app.use(express.json(), (await import('./tools.js')).default);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

describe('the tools', () => {
  it('bake offers the LoRAs of the LoRA menu, whatever folder the server was started from', async () => {
    expect((await get('/loras')).loras).toEqual([{ name: 'my-voice', path: path.join(engine, 'lora_output', 'my-voice'), sizeMb: 2 }]);
  });

  it.each([
    ['bf16', { sourcePath: engine, outputDir: engine }, 'sourcePath'],
    ['merge', { modelA: engine, modelB: engine, outputDir: engine }, 'modelB'],
    ['bake', { basePath: engine, loraPath: engine, outputDir: engine }, 'loraPath'],
  ])('%s: refuses what is missing, else starts, and tells how it went', async (tool, body, input) => {
    expect(await get(`/${tool}/status`)).toEqual({ status: 'idle' });
    expect((await post(`/${tool}/start`, { ...body, outputDir: '' })).body.error).toMatch(/outputDir is required/);
    expect(await post(`/${tool}/start`, { ...body, [input]: '/no/such' })).toMatchObject({ code: 400, body: { error: expect.stringMatching(/not found: \/no\/such/) } });
    expect(await post(`/${tool}/start`, body)).toMatchObject({ code: 200, body: { status: 'started' } });
    for (let i = 0; i < 500 && (await get(`/${tool}/status`)).status === 'running'; i++) await new Promise((r) => setTimeout(r, 10));
    expect((await get(`/${tool}/status`)).status).toBe('error');
    await post(`/${tool}/reset`);
    expect(await get(`/${tool}/status`)).toEqual({ status: 'idle' });
  });

  it('offers only whole models', async () => {
    const index = JSON.stringify({ weight_map: { a: 'model-1.safetensors', b: 'model-2.safetensors' } });
    for (const [name, file] of [['whole', 'model.safetensors'], ['stopped', 'model-1.safetensors'], ['x.partial', 'model.safetensors'], ['x.partial/sub', 'model.safetensors'], ['org/whole', 'model.safetensors'], ['org/stopped', 'model-1.safetensors']]) {
      const dir = path.join(engine, 'checkpoints', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, file), 'x');
      if (file !== 'model.safetensors') writeFileSync(path.join(dir, 'model.safetensors.index.json'), index);
    }
    expect((await get('/models')).models.map((m: { name: string }) => m.name).sort()).toEqual(['org/whole', 'whole']);
  });

  it.each([
    ['bf16', { sourcePath: 'big' }], ['merge', { modelA: 'big', modelB: 'big' }], ['bake', { basePath: 'big', loraPath: 'big' }],
  ])('%s: refuses before it starts when the disk has no room', async (tool, inputs) => {
    const big = path.join(engine, 'checkpoints', 'big');
    mkdirSync(big, { recursive: true });
    writeFileSync(path.join(big, 'model.safetensors'), Buffer.alloc(3000));
    vi.mocked(statfsSync).mockReturnValueOnce({ bavail: 1024 ** 3 + 2000, bsize: 1 } as never);
    const body = Object.fromEntries(Object.keys(inputs).map((k) => [k, big]));
    expect(await post(`/${tool}/start`, { ...body, outputDir: path.join(engine, 'checkpoints', 'new') })).toMatchObject({ code: 507, body: { code: 'disk_full', neededBytes: 1024 ** 3 + 3000 } });
    expect((await get(`/${tool}/status`)).status).toBe('idle');
  });

  it('merge refuses an unknown method', async () => {
    expect((await post('/merge/start', { modelA: engine, modelB: engine, outputDir: engine, method: 'x' })).code).toBe(400);
  });
});
