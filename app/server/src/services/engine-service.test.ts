// @vitest-environment node
// The engine's JSON routes for its models, its LoRA and the audio analysis, called by name (a small HTTP server stands for it).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dataDir = mkdtempSync(path.join(tmpdir(), 'engine-service-'));
const engineConfig = vi.hoisted(() => ({ acestep: { apiUrl: '' }, database: { path: '' } }));
vi.mock('../config/index.js', () => ({ config: engineConfig }));

const engine = await import('./engine-service.js');
const { saveVaeChoice } = await import('./vae-choice.js');

const seen: Array<{ route: string; body: unknown }> = [];
let answer: (route: string) => { status: number; body: unknown };
let server: Server;

beforeAll(async () => {
  engineConfig.database.path = path.join(dataDir, 'acestep.db');
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const route = `${req.method} ${req.url}`;
      seen.push({ route, body: raw ? JSON.parse(raw) : undefined });
      const { status, body } = answer(route);
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  engineConfig.acestep.apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); rmSync(dataDir, { recursive: true, force: true }); });
beforeEach(() => { seen.length = 0; });

const task = (outcome: object) => (route: string) =>
  ({ status: 200, body: route.startsWith('POST') ? { task_id: 't1' } : outcome });

describe('reloadEngine', () => {
  it('sends only what changes, and the kept VAE with it', async () => {
    saveVaeChoice('scragvae');
    answer = task({ status: 'succeeded', result: { status: '✅ loaded', settings: {} } });
    expect(await engine.reloadEngine({ quantization: false }, 1)).toBe('✅ loaded');
    expect(seen.map((s) => s.route)).toEqual(['POST /v1/studio/service', 'GET /v1/studio/tasks/t1']);
    expect(seen[0].body).toEqual({ vae_checkpoint: 'scragvae', quantization: false });
    await engine.reloadEngine({ vae_checkpoint: 'official' }, 1);
    expect(seen[2].body).toEqual({ vae_checkpoint: 'official' });
  });

  it("fails with the engine's words", async () => {
    answer = task({ status: 'failed', error: 'Error initializing model: boom' });
    await expect(engine.reloadEngine({ config_path: 'x' }, 1)).rejects.toThrow(/^Error initializing model: boom$/);
  });
});

describe('the settings, the LoRA and the analysis', () => {
  it('reads the settings the engine runs with', async () => {
    answer = () => ({ status: 200, body: { quantization: true } });
    expect((await engine.readEngineSettings()).quantization).toBe(true);
    expect(seen[0].route).toBe('GET /v1/studio/service');
  });

  it('sends each LoRA action and returns what the engine says, a refusal included', async () => {
    answer = () => ({ status: 200, body: { message: '❌ no' } });
    expect(await engine.engineLora.load('./lora_output/a')).toBe('❌ no');
    await engine.engineLora.unload();
    await engine.engineLora.setScale(0.6);
    await engine.engineLora.setEnabled(false);
    expect(seen).toEqual([
      { route: 'POST /v1/studio/lora/load', body: { path: './lora_output/a' } },
      { route: 'POST /v1/studio/lora/unload', body: {} },
      { route: 'POST /v1/studio/lora/scale', body: { scale: 0.6 } },
      { route: 'POST /v1/studio/lora/enabled', body: { enabled: false } },
    ]);
  });

  it('says why a request was refused', async () => {
    answer = () => ({ status: 422, body: { detail: 'path: no such file' } });
    await expect(engine.analyzeWithEngine('/x.mp3', 1)).rejects.toThrow('path: no such file');
    await expect(engine.engineLora.load('x')).rejects.toThrow('path: no such file');
  });

  it('gives the analysis of a local file', async () => {
    answer = task({ status: 'succeeded', result: { bpm: 96 } });
    expect(await engine.analyzeWithEngine('/a.mp3', 1)).toEqual({ bpm: 96 });
    expect(seen[0]).toEqual({ route: 'POST /v1/studio/analyze', body: { path: '/a.mp3' } });
  });
});

describe('the engine page', () => {
  it('is no longer read by component number, nor called for the models, the LoRA or an analysis', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['../routes/lora.ts', '../routes/generate.ts', '../routes/models.ts', '../routes/writing.ts', '../routes/audio-analysis.ts', './acestep.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf-8');
      expect(source, file).not.toMatch(/\.predict\(|\/config`|COMPONENT_ID|handle_file/);
    }
  });
});
