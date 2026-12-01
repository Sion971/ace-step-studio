// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

const execFile = vi.fn();
vi.mock('node:child_process', () => ({ execFile: (...a: unknown[]) => execFile(...a) }));
const { readGpuStats } = await import('./gpu-stats.js');

beforeEach(() => execFile.mockReset());

describe('readGpuStats', () => {
  it('reads nvidia-smi without blocking the server: the answer comes later, the event loop keeps running', async () => {
    let answer: ((err: Error | null, out: string) => void) | null = null;
    execFile.mockImplementation((bin: string, _args: unknown, _opts: unknown, cb: any) => { if (bin === 'nvidia-smi') answer = cb; });
    const pending = readGpuStats();
    let loopRan = false;
    await new Promise<void>((r) => setImmediate(() => { loopRan = true; r(); }));
    expect(loopRan).toBe(true);
    answer!(null, 'NVIDIA GeForce RTX 5060, 8151, 2048, 37, 52\n');
    expect(await pending).toEqual({ gpu: 'NVIDIA GeForce RTX 5060', vram_total: 8, vram_used: 2, gpu_util: 37, gpu_temp: 52 });
    const [bin, args, opts] = execFile.mock.calls[0];
    expect(bin).toBe('nvidia-smi');
    expect(args).toContain('--format=csv,noheader,nounits');
    expect(opts.timeout).toBe(3000);
  });

  it('fails when nvidia-smi is missing or fails', async () => {
    execFile.mockImplementation((bin: string, _args: unknown, _opts: unknown, cb?: (e: Error, out: string) => void) => {
      if (bin === 'nvidia-smi') cb!(new Error('ENOENT'), '');
    });
    await expect(readGpuStats()).rejects.toThrow('ENOENT');
  });
});
