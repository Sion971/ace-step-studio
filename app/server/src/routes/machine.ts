// routes/machine.ts: /api/generate/limits and /system-info, what this computer can do and how busy it is.
import { Router, Response } from 'express';
import { readGpuStats } from '../services/gpu-stats.js';
import { hardwareCard, type GpuBackend } from '../services/hardware-mode.js';

const router = Router();

// Longest duration, and most songs at once, the engine accepts for this machine (they depend on the GPU's memory, and on the language model).
// The interface asks for it before it lets the duration slider go up; 503 while the engine has not printed it yet.
router.get('/limits', async (_req, res: Response) => {
  const { pipelineManager } = await import('../services/pipeline-manager.js');
  const limits = pipelineManager.getLimits();
  if (!limits) {
    res.status(503).json({ error: 'The engine has not reported its limits yet' });
    return;
  }
  res.json({
    max_duration_with_lm: limits.withLm, max_duration_without_lm: limits.withoutLm,
    max_songs_with_lm: limits.songsWithLm, max_songs_without_lm: limits.songsWithoutLm,
  });
});

// GPU/System info endpoint - uses nvidia-smi for real data (cached 2s)
let systemInfoCache: { data: any; ts: number } = { data: null, ts: 0 };
// Sans nvidia-smi (CPU, AMD, Intel), on ne le relance qu'une fois par minute, sans afficher l'erreur de cmd.
let nvidiaSmiRetryAt = 0;
router.get('/system-info', async (_req, res: Response) => {
  const now = Date.now();
  if (systemInfoCache.data && now - systemInfoCache.ts < 2000) {
    res.json(systemInfoCache.data);
    return;
  }

  const os = await import('os');

  let gpu = 'N/A', vram_total = 0, vram_used = 0, gpu_util = 0, gpu_temp = 0;
  let gpu_backend: GpuBackend | undefined;

  try {
    if (now < nvidiaSmiRetryAt) throw new Error('nvidia-smi indisponible');
    ({ gpu, vram_total, vram_used, gpu_util, gpu_temp } = await readGpuStats());
    gpu_backend = 'cuda';
  } catch {
    if (now >= nvidiaSmiRetryAt) nvidiaSmiRetryAt = now + 60_000;
    // AMD or Intel card: no live readings, but its name and memory from the install's profile.
    const card = hardwareCard();
    gpu_backend = card?.backend;
    if (card && (card.backend === 'rocm' || card.backend === 'xpu')) {
      if (card.name) gpu = card.name;
      if (card.vramGb) vram_total = card.vramGb;
    }
  }

  const totalMem = Math.round(os.totalmem() / 1024 / 1024 / 1024 * 10) / 10;
  const freeMem = Math.round(os.freemem() / 1024 / 1024 / 1024 * 10) / 10;
  const usedMem = Math.round((totalMem - freeMem) * 10) / 10;
  const cpus = os.cpus();
  const cpuCount = cpus.length;
  const cpuLoad = cpus.reduce((sum, cpu) => {
    const total = Object.values(cpu.times).reduce((a, b) => a + b, 0);
    return sum + (1 - cpu.times.idle / total);
  }, 0) / cpuCount * 100;

  const data = {
    gpu, vram_total, vram_used, gpu_util, gpu_temp, gpu_backend,
    ram_total: totalMem, ram_used: usedMem,
    cpu_cores: cpuCount, cpu_util: Math.round(cpuLoad),
  };
  systemInfoCache = { data, ts: now };
  res.json(data);
});

export default router;
