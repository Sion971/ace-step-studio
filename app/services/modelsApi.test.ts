// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { modelsApi } from './modelsApi';

const answers = (body: BodyInit, status = 200) => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;
const stream = (...parts: Uint8Array[]) => new ReadableStream<Uint8Array>({ start(c) { parts.forEach((p) => c.enqueue(p)); c.close(); } });

it('follows a download to its end, an event cut in two included', async () => {
  const bytes = new TextEncoder().encode('data: {"status":"progress","message":"model 7%"}\n\ndata: {"status":"done"}\n\n');
  const seen: number[] = [];
  expect(await modelsApi.download('m', 'tok', (p) => seen.push(p), answers(stream(bytes.slice(0, 60), bytes.slice(60))))).toBe(true);
  expect(seen).toEqual([7]);
});

it('a download cut, failed or refused is not a success', async () => {
  for (const body of ['data: {"status":"progress","message":"99%"}\n\n', 'data: {"status":"error","message":"done"}\n\n', '']) {
    expect(await modelsApi.download('m', 'tok', () => {}, answers(body)), body).toBe(false);
  }
  expect(await modelsApi.download('m', 'tok', () => {}, answers('data: {"status":"done"}\n\n', 400))).toBe(false);
  expect(await modelsApi.download('m', 'tok', () => {}, vi.fn(async () => { throw new Error('down'); }) as unknown as typeof fetch)).toBe(false);
});

it('a change of model says why it failed', async () => {
  expect(await modelsApi.switchTo({ model: 'm' }, 'tok', answers('{"success":true,"lora":"lost"}'))).toEqual({ ok: true, lora: 'lost' });
  expect(await modelsApi.switchTo({ model: 'm' }, 'tok', answers('{"error":"no room"}', 500))).toEqual({ ok: false, reason: 'no room' });
  expect(await modelsApi.switchTo({ model: 'm' }, 'tok', answers('<html>', 502))).toEqual({ ok: false, reason: 'HTTP 502' });
});

it('a list the server refuses is an error, not an empty list', async () => {
  await expect(modelsApi.list(undefined, answers('{"error":"x"}', 500))).rejects.toThrow('500');
});

it('is the only door of the page to the models and the state of the machine', () => {
  const root = path.resolve(__dirname, '..');
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'App.tsx', 'components', 'services', 'utils', 'context'], { cwd: root, encoding: 'utf8' }).split('\n');
  const code = files.filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.') && f !== 'services/modelsApi.ts' && existsSync(path.join(root, f)));
  expect(code.length).toBeGreaterThan(100);
  expect(code.filter((f) => /[`'"]\/api\/generate\/(models|model-status|system-info|limits|download-|switch-model)/.test(readFileSync(path.join(root, f), 'utf8')))).toEqual([]);
});
