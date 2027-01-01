// @vitest-environment node
//
// A paused training was forgotten with the Studio closed: the next start began an empty LoRA. A node script stands in for train.py.
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const disk = vi.hoisted(() => ({ isHeld: false }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, renameSync: (from: string, to: string) => {
    if (disk.isHeld) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    fs.renameSync(from, to);
  } };
});

const dir = mkdtempSync(path.join(tmpdir(), 'training-resume-'));
process.env.DATABASE_PATH = path.join(dir, 'data', 'test.db');
process.env.ACESTEP_PATH = dir;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const checkpoint = (epoch: number, file = 'adapter_model.safetensors') => {
  const folder = `out/checkpoints/epoch_${epoch}`;
  mkdirSync(path.join(dir, folder), { recursive: true });
  writeFileSync(path.join(dir, folder, file), 'x');
  return folder;
};
const saved = (epoch: number) => `console.log('[OK] Checkpoint saved at epoch ${epoch}: out/checkpoints/epoch_${epoch}');`;
const PAUSE = (epoch: number) => `${saved(epoch)} console.log('[PAUSED] Training paused after epoch ${epoch}/20. Resume from: out/checkpoints/epoch_${epoch}');`;
const FAIL = `console.log('[FAIL] Training failed: CUDA out of memory'); process.exitCode = 1;`;

/** The Studio opened again: nothing is left in memory. */
const reopen = async () => { vi.resetModules(); return (await import('./training-runner.js')).trainingRunner; };
const run = async (script: string, params: object = {}, during?: (runner: Awaited<ReturnType<typeof reopen>>) => Promise<void>) => {
  const runner = await reopen();
  writeFileSync(path.join(dir, 'train.py'), script);
  const finished = new Promise<void>((resolve) => runner.onFinish(resolve));
  runner.start(params, process.execPath, dir);
  await during?.(runner);
  await finished;
  return runner;
};
const resumeFrom = async () => (await reopen()).getStatus().resumeFrom;
const stopOnce = (word: string) => async (runner: Awaited<ReturnType<typeof reopen>>) => {
  while (!runner.getStatus().log.includes(word)) await new Promise((r) => setTimeout(r, 10));
  runner.stop();
};

beforeEach(() => { rmSync(path.join(dir, 'data'), { recursive: true, force: true }); rmSync(path.join(dir, 'out'), { recursive: true, force: true }); });

it('a pause is still there once the Studio was closed', async () => {
  const at = checkpoint(4);
  expect((await run(PAUSE(4))).getStatus()).toMatchObject({ state: 'paused', resumeFrom: at });
  expect((await reopen()).getStatus()).toMatchObject({ state: 'idle', resumeFrom: at });
});

it('so is the last checkpoint of a run that failed, or that ended with the Studio', async () => {
  const at = checkpoint(10);
  expect((await run(saved(10) + FAIL)).getStatus()).toMatchObject({ state: 'error', resumeFrom: at });
  rmSync(path.join(dir, 'data'), { recursive: true });
  // A power cut: nothing says that the run is over.
  await run(`${saved(10)} setInterval(() => {}, 1000);`, {}, async (runner) => {
    while (!runner.getStatus().log.includes('epoch 10')) await new Promise((r) => setTimeout(r, 10));
    expect(runner.getStatus().resumeFrom).toBeNull(); // it runs: nothing to resume yet
    expect(await resumeFrom()).toBe(at);
    (runner as unknown as { process: { kill: (s: string) => void } }).process.kill('SIGKILL');
  });
});

it('a checkpoint is noted once it is whole, not when its weights are written', async () => {
  const at = checkpoint(4);
  checkpoint(8);
  await run(`${saved(4)} console.log('[INFO] LoRA adapter saved to out/checkpoints/epoch_8'); ${FAIL}`);
  expect(await resumeFrom()).toBe(at);
});

it('a run resumed that fails at once can be resumed from the same place, then from its own checkpoints', async () => {
  const at = checkpoint(4);
  await run(FAIL, { resumeCheckpoint: at });
  expect(await resumeFrom()).toBe(at);
  const next = checkpoint(8);
  await run(saved(8) + FAIL, { resumeCheckpoint: at });
  expect(await resumeFrom()).toBe(next);
});

it('nothing is left to resume after a run that ended, nor after one started from nothing', async () => {
  const at = checkpoint(4);
  await run(PAUSE(4));
  await run(saved(4), { resumeCheckpoint: at });
  expect(await resumeFrom()).toBeNull();
  await run(PAUSE(4));
  await run(FAIL);
  expect(await resumeFrom()).toBeNull();
});

it('Stop gives up a run started from nothing, and keeps the place of one resumed', async () => {
  const at = checkpoint(4);
  const going = `${saved(4)} setInterval(() => {}, 1000);`;
  await run(going, {}, stopOnce('epoch 4'));
  expect(await resumeFrom()).toBeNull();
  await run(going, { resumeCheckpoint: at }, stopOnce('epoch 4'));
  expect(await resumeFrom()).toBe(at);
});

it('the place is noted although another program holds the file (an antivirus, on Windows)', async () => {
  const at = checkpoint(4);
  disk.isHeld = true;
  try { await run(PAUSE(4)); } finally { disk.isHeld = false; }
  expect(await resumeFrom()).toBe(at);
  expect(readdirSync(path.join(dir, 'data'))).not.toContain('training-resume.json.tmp');
});

it('a checkpoint deleted, or a file that cannot be read, gives nothing', async () => {
  checkpoint(4, 'lokr_weights.safetensors');
  await run(PAUSE(4), { adapterType: 'lokr' });
  expect(await resumeFrom()).toBe('out/checkpoints/epoch_4');
  rmSync(path.join(dir, 'out'), { recursive: true });
  expect(await resumeFrom()).toBeNull();
  for (const text of ['{', 'null', '{"checkpoint":5}', '[]']) {
    writeFileSync(path.join(dir, 'data', 'training-resume.json'), text);
    expect(await resumeFrom(), text).toBeNull();
  }
});
