// services/benchmark-instance.ts
//
// The Studio's one benchmark runner (services/benchmark.ts), wired to the engine client, the audio folder and nvidia-smi.
// The engine client is loaded on first use, so that the guard (middleware/training-busy.ts) can read isRunning() cheaply.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/index.js';
import { BenchmarkRunner } from './benchmark.js';
import { readVramUsedMib } from './gpu-stats.js';
import { work } from './work.js';

const acestep = () => import('./acestep.js');

export const benchmarkRunner = new BenchmarkRunner({
  // Read when used, not at load: the guard loads this module, and some tests mock a config without a database.
  get dir() { return path.join(path.dirname(config.database.path), 'benchmarks'); },
  generate: async (params) => (await acestep()).generateMusicViaAPI(params as never),
  status: async (jobId) => (await acestep()).getJobStatus(jobId),
  cleanup: (jobId) => { void acestep().then((m) => m.cleanupJob(jobId)); },
  // The job on the card is not marked as cancelled here: it stays "running" until the engine has really let it go, so the
  // run ends with a free engine. One still in the queue has nothing to interrupt.
  interrupt: async (jobId) => {
    const m = await acestep();
    if ((await m.getJobStatus(jobId)).status === 'queued') m.cancelJob(jobId);
    else await m.interruptEngine();
  },
  removeAudio: async (url) => (await import('./local-audio.js')).removeEngineCopy(url, config.storage.audioDir),
  readVramMib: () => readVramUsedMib(),
  engineIdle: async () => !(await acestep()).hasUnfinishedGeneration(),
  removeJobFiles: async (jobId) => {
    const { removeEngineCopy } = await import('./local-audio.js');
    const files = await readdir(config.storage.audioDir).catch(() => [] as string[]);
    for (const f of files) if (f.startsWith(`${jobId}_`)) await removeEngineCopy(`/audio/${f}`, config.storage.audioDir);
  },
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollMs: 2000,
  songTimeoutMs: 2 * 60 * 60 * 1000,
});
work.watch('benchmark', () => benchmarkRunner.isRunning());
