// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';

// routes/models.ts reaches for the server's settings and the engine as soon as it is imported. They are replaced: what is under test is a
// model download from the menu (GET /download-model, GET /download-status), with huggingface-cli replaced by a fake process the test drives.
vi.mock('../config/index.js', () => ({ config: { acestep: { apiUrl: 'http://127.0.0.1:9' }, storage: {} } }));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../services/acestep.js', () => ({ resolvePythonPath: vi.fn(() => 'python') }));


class FakeProc extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill = vi.fn();
}
const procs: FakeProc[] = [];
vi.mock('child_process', () => ({ spawn: vi.fn(() => { const p = new FakeProc(); procs.push(p); return p; }) }));

const { default: router } = await import('./models.js');

const MODEL = 'acestep-v15-xl-sft';

describe('model download from the menu', () => {
  let server: Server;
  let base: string;
  let engineDir: string;
  const originalPath = process.env.ACESTEP_PATH;

  /** Opens the download stream; `events` fills as the server writes, `close` leaves (the page goes away). */
  const open = async () => {
    const controller = new AbortController();
    const res = await fetch(`${base}/download-model?model=${MODEL}`, { signal: controller.signal });
    const events: Array<{ status: string; percent?: number }> = [];
    const reader = res.body!.getReader();
    const ended = (async () => {
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          buffer += decoder.decode(value, { stream: true });
          let i: number;
          while ((i = buffer.indexOf('\n\n')) >= 0) {
            events.push(JSON.parse(buffer.slice(0, i).replace(/^data: /, '')));
            buffer = buffer.slice(i + 2);
          }
        }
      } catch {
        // aborted
      }
    })();
    return { events, ended, close: () => controller.abort() };
  };
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(check()).toBe(true);
  };
  const status = async () => (await (await fetch(`${base}/download-status`)).json()) as { downloads: Array<{ model: string; percent: number | null }> };

  beforeAll(async () => {
    const app = express();
    app.use('/api/generate', router);
    await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/generate`;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
  });
  beforeEach(() => {
    procs.length = 0;
    engineDir = mkdtempSync(path.join(tmpdir(), 'studio-download-'));
    mkdirSync(path.join(engineDir, 'checkpoints', MODEL), { recursive: true });
    process.env.ACESTEP_PATH = engineDir;
  });
  afterEach(() => {
    rmSync(engineDir, { recursive: true, force: true });
    if (originalPath === undefined) delete process.env.ACESTEP_PATH; else process.env.ACESTEP_PATH = originalPath;
  });

  it('the download goes on when the page that asked for it goes away, and the status says how far it is', async () => {
    const first = await open();
    await until(() => procs.length === 1);
    procs[0].stderr.emit('data', Buffer.from('model-00001-of-00004.safetensors:  37%|###'));
    await until(() => first.events.some((e) => e.status === 'progress'));
    first.close();
    await first.ended;
    await new Promise((r) => setTimeout(r, 30));
    expect(procs[0].kill).not.toHaveBeenCalled();
    expect(await status()).toEqual({ downloads: [{ model: MODEL, percent: 37 }] });
    procs[0].emit('close', 0);
    let after = await status();
    for (let i = 0; i < 100 && after.downloads.length; i++) { await new Promise((r) => setTimeout(r, 10)); after = await status(); }
    expect(after).toEqual({ downloads: [] });
  });

  it('a failed download leaves its reason in the terminal', async () => {
    const said: string[] = [];
    const spies = (['log', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { said.push(a.join(' ')); }));
    const page = await open();
    await until(() => procs.length === 1);
    procs[0].stderr.emit('data', Buffer.from('model.safetensors:  41%|####\rmodel.safetensors:  42%|####'));
    procs[0].stderr.emit('data', Buffer.from('Traceback\n  File x\nRuntimeError: error sending request for url (https://us.aws.cdn.hf.co/xorbs/7d?Policy=eyJ&Signature=MEQ)\n'));
    procs[0].emit('close', 1);
    await page.ended;
    spies.forEach((s) => s.mockRestore());
    expect(page.events.at(-1)).toMatchObject({ status: 'error' });
    expect(said).toEqual([
      `[Download] ${MODEL}: started`,
      `[Download] ${MODEL}: failed (exit 1): RuntimeError: error sending request for url (https://us.aws.cdn.hf.co/…)`,
    ]);
  });

  it('asking again for a model being downloaded follows that download: one process, and the end reaches the new page', async () => {
    const first = await open();
    await until(() => procs.length === 1);
    first.close();
    const again = await open();
    await until(() => again.events.length > 0);
    expect(again.events[0]).toMatchObject({ status: 'downloading' });
    expect(procs).toHaveLength(1);
    procs[0].emit('close', 0);
    await again.ended;
    expect(again.events.at(-1)).toMatchObject({ status: 'done' });
  });
});
