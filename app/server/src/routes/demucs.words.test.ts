// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const seen = vi.hoisted(() => ({ dir: '', words: [] as number[], argument: '' }));
vi.mock('../config/index.js', () => ({ config: {
  demucsStaging: { get dir() { return seen.dir; }, ttlMs: 1e9 }, pipeline: { pythonPath: 'python' },
  demucs: { pythonPath: 'python', scriptPath: 'demucs_separate.py', timeoutMs: 1000 },
} }));
vi.mock('../services/acestep.js', () => ({ generationActive: () => false }));
vi.mock('../services/ai-cover.js', () => ({ aiCover: { busy: () => false } }));
vi.mock('../services/stem-card.js', () => ({
  stemCard: {}, demucsPythons: () => ['python'], firstDevice: () => 'cpu',
  separateWithFallback: (_pythons: string[], run: (python: string, device: string) => unknown) => run('python', 'cpu'),
  runDemucsScript: async ({ args }: { args: string[] }) => {
    seen.argument = args[4];
    seen.words = JSON.parse(readFileSync(args[4], 'utf8')) as number[];
    return { success: true, stems: {} };
  },
}));

let server: Server;
beforeAll(async () => {
  seen.dir = mkdtempSync(path.join(os.tmpdir(), 'demucs-route-'));
  const { default: router } = await import('./demucs.js');
  server = await new Promise<Server>(done => { const s = express().use(router).listen(0, () => done(s)); });
});
afterAll(() => { server.close(); rmSync(seen.dir, { recursive: true, force: true }); });

it('gives the script every word of a long rap, in a file removed afterwards', async () => {
  const words = Array.from({ length: 4000 }, (_, i) => i / 10);
  const form = new FormData();
  form.append('audio', new Blob(['x']), 'a.wav');
  form.append('stems', '2');
  form.append('words', JSON.stringify(words));
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/separate`, { method: 'POST', body: form });
  expect(res.status).toBe(200);
  expect(seen.words).toEqual(words);
  expect(existsSync(seen.argument)).toBe(false);
});
