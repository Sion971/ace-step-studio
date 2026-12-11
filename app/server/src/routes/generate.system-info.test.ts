// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// GET /api/generate/system-info on an AMD or Intel card: nvidia-smi is absent, so the panel said "N/A" with 0 GB. The card's
// name, its memory and its kind now come from hardware_profile.env (written by the installers), and the answer says the kind.
vi.mock('../db/pool.js', () => ({ pool: {} }));
vi.mock('../db/sqlite.js', () => ({ generateUUID: () => 'id' }));
vi.mock('../config/index.js', () => ({ config: { acestep: { apiUrl: 'http://127.0.0.1:9' }, storage: {}, pipeline: { aceStepDir: '/nonexistent/ACE-Step-1.5' } } }));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../services/gradio-client.js', () => ({ getGradioClient: vi.fn() }));
vi.mock('../services/acestep.js', () => ({
  generateMusicViaAPI: vi.fn(), getJobStatus: vi.fn(), getAudioStream: vi.fn(), discoverEndpoints: vi.fn(), checkSpaceHealth: vi.fn(), cleanupJob: vi.fn(),
  cancelJob: vi.fn(), cancelAllJobs: vi.fn(), getJobRawResponse: vi.fn(), downloadAudioToBuffer: vi.fn(), resolvePythonPath: vi.fn(() => 'python'),
}));
vi.mock('../services/storage/factory.js', () => ({ getStorageProvider: vi.fn() }));
vi.mock('../services/id3-tagger.js', () => ({ tagMp3Buffer: vi.fn(), fetchCoverImage: vi.fn(), updateMp3Cover: vi.fn() }));
vi.mock('../services/cover-jobs.js', () => ({ startCoverGen: vi.fn(), consumeCoverState: vi.fn(), getCoverState: vi.fn() }));
const readGpuStats = vi.fn();
vi.mock('../services/gpu-stats.js', () => ({ readGpuStats: (...a: unknown[]) => readGpuStats(...a) }));

const { default: router } = await import('./generate.js');

describe('GET /api/generate/system-info', () => {
  let server: Server;
  let base: string;
  let dir: string;
  let clock = Date.now();
  const saved = { ...process.env };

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
    dir = mkdtempSync(path.join(tmpdir(), 'system-info-'));
    for (const k of ['HW_MODE', 'HW_GPU_NAME', 'HW_GPU_BACKEND', 'HW_VRAM_MIB', 'HW_VRAM_TORCH_MIB']) delete process.env[k];
    process.env.HARDWARE_PROFILE_PATH = path.join(dir, 'hardware_profile.env');
    // Past the route's 2 s cache and its one-minute pause after a failed nvidia-smi.
    clock += 120_000;
    vi.spyOn(Date, 'now').mockReturnValue(clock);
    readGpuStats.mockReset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...saved };
    rmSync(dir, { recursive: true, force: true });
  });

  const info = async () => (await (await fetch(`${base}/system-info`)).json()) as Record<string, unknown>;

  it('an AMD card without nvidia-smi: name, memory and kind from the profile', async () => {
    readGpuStats.mockRejectedValue(new Error('spawn nvidia-smi ENOENT'));
    writeFileSync(process.env.HARDWARE_PROFILE_PATH!,
      'HW_GPU_NAME="AMD Radeon RX 7800 XT"\nHW_GPU_BACKEND="rocm"\nHW_MODE="gpu"\nHW_VRAM_MIB="16368"\nHW_VRAM_TORCH_MIB="16368"\n');
    const data = await info();
    expect(data.gpu).toBe('AMD Radeon RX 7800 XT');
    expect(data.vram_total).toBe(16);
    expect(data.vram_used).toBe(0);
    expect(data.gpu_backend).toBe('rocm');
  });

  it('an Intel card in a Windows profile (no quotes)', async () => {
    readGpuStats.mockRejectedValue(new Error('spawn nvidia-smi ENOENT'));
    writeFileSync(process.env.HARDWARE_PROFILE_PATH!, 'HW_GPU_NAME=IntelR ArcTM A770\r\nHW_GPU_BACKEND=xpu\r\nHW_MODE=gpu\r\nHW_VRAM_MIB=16256\r\n');
    const data = await info();
    expect(data.gpu).toBe('IntelR ArcTM A770');
    expect(data.vram_total).toBe(15.9);
    expect(data.gpu_backend).toBe('xpu');
  });

  it('the processor (no card): unchanged, N/A', async () => {
    readGpuStats.mockRejectedValue(new Error('spawn nvidia-smi ENOENT'));
    writeFileSync(process.env.HARDWARE_PROFILE_PATH!, 'HW_GPU_NAME="aucun GPU NVIDIA"\nHW_GPU_BACKEND="cpu"\nHW_MODE="cpu"\nHW_VRAM_MIB="0"\n');
    const data = await info();
    expect(data.gpu).toBe('N/A');
    expect(data.vram_total).toBe(0);
    expect(data.gpu_backend).toBe('cpu');
  });

  it('no profile and no nvidia-smi: unchanged, N/A', async () => {
    readGpuStats.mockRejectedValue(new Error('spawn nvidia-smi ENOENT'));
    const data = await info();
    expect(data.gpu).toBe('N/A');
    expect(data.vram_total).toBe(0);
  });

  it('NVIDIA: the live readings, kind cuda', async () => {
    readGpuStats.mockResolvedValue({ gpu: 'NVIDIA GeForce RTX 5060', vram_total: 8, vram_used: 2.5, gpu_util: 40, gpu_temp: 55 });
    writeFileSync(process.env.HARDWARE_PROFILE_PATH!, 'HW_GPU_NAME="NVIDIA GeForce RTX 5060"\nHW_MODE="gpu"\nHW_VRAM_MIB="8151"\n');
    const data = await info();
    expect(data).toMatchObject({ gpu: 'NVIDIA GeForce RTX 5060', vram_total: 8, vram_used: 2.5, gpu_util: 40, gpu_temp: 55, gpu_backend: 'cuda' });
  });

  it('NVIDIA when nvidia-smi fails for a moment: N/A as before, not the profile figures', async () => {
    readGpuStats.mockRejectedValue(new Error('nvidia-smi timed out'));
    writeFileSync(process.env.HARDWARE_PROFILE_PATH!, 'HW_GPU_NAME="NVIDIA GeForce RTX 5060"\nHW_MODE="gpu"\nHW_VRAM_MIB="8151"\n');
    const data = await info();
    expect(data.gpu).toBe('N/A');
    expect(data.vram_total).toBe(0);
  });

  it('the installer\'s "no NVIDIA card" placeholder is not shown as a card name', async () => {
    readGpuStats.mockRejectedValue(new Error('spawn nvidia-smi ENOENT'));
    writeFileSync(process.env.HARDWARE_PROFILE_PATH!, 'HW_GPU_NAME="aucun GPU NVIDIA"\nHW_GPU_BACKEND="rocm"\nHW_MODE="gpu"\nHW_VRAM_MIB="8176"\n');
    const data = await info();
    expect(data.gpu).toBe('N/A');
    expect(data.vram_total).toBe(8);
  });

  it('an AMD install whose card PyTorch could not see runs on the processor: N/A, kind cpu', async () => {
    readGpuStats.mockRejectedValue(new Error('spawn nvidia-smi ENOENT'));
    writeFileSync(process.env.HARDWARE_PROFILE_PATH!, 'HW_GPU_NAME="aucun GPU NVIDIA"\nHW_GPU_BACKEND="rocm"\nHW_MODE="cpu"\nHW_VRAM_MIB="0"\n');
    const data = await info();
    expect(data.gpu).toBe('N/A');
    expect(data.gpu_backend).toBe('cpu');
  });
});
