// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// What is under test: after the engine reloads (a VAE or language model change reloads the DiT too), the LoRA the
// server holds is put back with its strength; it used to be dropped by the engine while the server and the interface
// went on saying it was loaded, and songs came out without it.
const predict = vi.fn();
vi.mock('../services/gradio-client.js', () => ({
  getGradioClient: async () => ({ predict }),
  callInitServiceWrapper: vi.fn(),
  fetchCurrentInitServiceValues: vi.fn(),
  QUANTIZATION_COMPONENT_ID: 1,
  MAIN_MODEL_PATH_COMPONENT_ID: 2,
}));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() }));

const { default: router, reapplyLoraAfterReload } = await import('./lora.js');

describe('the LoRA after an engine reload', () => {
  let server: Server;
  let base: string;
  const post = (route: string, body: object) =>
    fetch(`${base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const state = async () => (await (await fetch(`${base}/status`)).json()) as { loaded: boolean; active: boolean; scale: number; path: string };

  beforeEach(async () => {
    vi.stubEnv('HW_MODE', 'stream');
    predict.mockReset();
    const app = express();
    app.use(express.json());
    app.use('/api/lora', router);
    await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/lora`;
    predict.mockResolvedValueOnce({ data: ['✅ LoRA unloaded'] });
    await post('unload', {});
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  });

  const loadTechno = async (scale: number) => {
    predict.mockResolvedValueOnce({ data: ["✅ LoRA 'techno' loaded from ./lora_output/techno"] });
    await post('load', { lora_path: './lora_output/techno' });
    predict.mockResolvedValueOnce({ data: ['✅ scale set'] });
    await post('scale', { scale });
    predict.mockClear();
  };

  it('does nothing when no LoRA is loaded', async () => {
    predict.mockClear();
    expect(await reapplyLoraAfterReload(false)).toBe('none');
    expect(predict).not.toHaveBeenCalled();
  });

  it('loads the same LoRA again with its strength when the DiT stayed the same', async () => {
    await loadTechno(0.6);
    predict.mockResolvedValue({ data: ["✅ LoRA 'techno' loaded from ./lora_output/techno"] });
    expect(await reapplyLoraAfterReload(false)).toBe('reloaded');
    expect(predict).toHaveBeenNthCalledWith(1, '/load_lora', ['./lora_output/techno']);
    expect(predict).toHaveBeenNthCalledWith(2, '/set_lora_scale', [0.6]);
    expect(await state()).toMatchObject({ loaded: true, active: true, scale: 0.6, path: './lora_output/techno' });
  });

  it('keeps a LoRA switched off switched off', async () => {
    await loadTechno(1);
    predict.mockResolvedValueOnce({ data: ['off'] });
    await post('toggle', { enabled: false });
    predict.mockClear();
    predict.mockResolvedValue({ data: ["✅ LoRA 'techno' loaded from ./lora_output/techno"] });
    expect(await reapplyLoraAfterReload(false)).toBe('reloaded');
    expect(predict).toHaveBeenCalledWith('/set_use_lora', [false]);
    expect(await state()).toMatchObject({ loaded: true, active: false });
  });

  it('says the LoRA is lost, and no longer loaded, when the engine does not take it back', async () => {
    await loadTechno(1);
    predict.mockResolvedValueOnce({ data: ['❌ Failed to load LoRA: no such file'] });
    expect(await reapplyLoraAfterReload(false)).toBe('lost');
    expect(await state()).toMatchObject({ loaded: false, path: '' });
  });

  it('forgets the LoRA without loading it again when the DiT changed (it was made for the other model)', async () => {
    await loadTechno(1);
    expect(await reapplyLoraAfterReload(true)).toBe('cleared');
    expect(predict).not.toHaveBeenCalled();
    expect(await state()).toMatchObject({ loaded: false });
  });
});
