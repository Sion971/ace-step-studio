// @vitest-environment node
// A model whose files could not be put in place was announced as downloaded, then failed to load.
import { afterAll, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'download-run-'));
vi.mock('./engine-folder.js', () => ({ engineFolder: () => dir }));
vi.mock('./acestep.js', () => ({ resolvePythonPath: () => 'true' })); // "downloads" at once, without an error
const { runModelDownload } = await import('./model-download-run.js');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const end = (model: string) => new Promise<{ status: string; message?: string }>((resolve) => {
  void runModelDownload(model, (event) => { if (event.status !== 'progress') resolve(event as { status: string }); });
});

it('says done once the files are in place, and that it failed when they cannot be', async () => {
  for (const m of ['log', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  const model = 'acestep-v15-xl-turbo';
  const failed = await end(model);
  expect(failed.status).toBe('error');
  expect(failed.message).toContain('ENOENT');
  mkdirSync(path.join(dir, 'checkpoints', model), { recursive: true });
  for (const f of ['model.safetensors', 'config.json']) writeFileSync(path.join(dir, 'checkpoints', model, f), 'x');
  expect((await end(model)).status).toBe('done');
});
