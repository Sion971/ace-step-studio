// services/gpu-stats.ts
//
// The card's name, memory, load and temperature, from nvidia-smi. Run without blocking: /system-info is asked every few
// seconds by the page, and a synchronous call stopped the whole server (requests, queue, progress) while nvidia-smi
// answered, up to its 3 s limit when the driver is busy.
import { execFile } from 'node:child_process';

export interface GpuStats {
  gpu: string;
  vram_total: number; // GB
  vram_used: number;  // GB
  gpu_util: number;   // %
  gpu_temp: number;   // °C
}

const QUERY = ['--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'];

export function readGpuStats(timeoutMs = 3000): Promise<GpuStats> {
  return new Promise((resolve, reject) => {
    execFile('nvidia-smi', QUERY, { encoding: 'utf-8', timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) { reject(err); return; }
      const parts = String(stdout).trim().split('\n')[0].split(',').map((s) => s.trim());
      const gb = (mib: string | undefined) => Math.round(parseInt(mib || '0') / 1024 * 10) / 10;
      resolve({
        gpu: parts[0] || 'NVIDIA GPU',
        vram_total: gb(parts[1]),
        vram_used: gb(parts[2]),
        gpu_util: parseInt(parts[3] || '0'),
        gpu_temp: parseInt(parts[4] || '0'),
      });
    });
  });
}

/** The card's used memory in MiB (whole device, as ACE Music's benchmark reads it); null without nvidia-smi. */
export function readVramUsedMib(timeoutMs = 3000): Promise<number | null> {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { encoding: 'utf-8', timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      const v = err ? NaN : parseInt(String(stdout).trim().split('\n')[0], 10);
      resolve(Number.isFinite(v) ? v : null);
    });
  });
}
