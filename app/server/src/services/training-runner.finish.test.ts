// @vitest-environment node
//
// The runner tells the route when a run ends, so the engine stopped for training can be restarted. A node script stands in for
// train.py (node runs any file given as the entry point, whatever its extension).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

process.env.DATABASE_PATH = path.join(mkdtempSync(path.join(tmpdir(), 'runner-data-')), 'test.db'); // where the place to resume is noted

describe('training runner onFinish', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'runner-finish-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = async (script: string) => {
    writeFileSync(path.join(dir, 'train.py'), script);
    const { trainingRunner } = await import('./training-runner.js');
    const finished = new Promise<void>((resolve) => trainingRunner.onFinish(resolve));
    trainingRunner.start({} as any, process.execPath, dir);
    await finished;
    return trainingRunner;
  };

  it('fires once when the run completes', async () => {
    const runner = await run('console.log("done");');
    expect(runner.getStatus().state).toBe('completed');
    expect(runner.isRunning()).toBe(false);
  });

  it('fires when the run fails', async () => {
    const runner = await run('console.error("boom"); process.exit(3);');
    expect(runner.getStatus().state).toBe('error');
  });

  it('says why it failed: the end of the traceback, not its first line', async () => {
    const lines = ['Traceback (most recent call last):', '  File "train.py", line 3, in <module>', '    main()', "KeyError: 'x'", '',
      'During handling of the above exception, another exception occurred:', '', 'Traceback (most recent call last):', '  File "train.py", line 9, in main', 'ValueError: no tensors in ./datasets'];
    const runner = await run(`process.stderr.write(${JSON.stringify(lines.join('\n'))}); process.exitCode = 1;`); // no end of line
    expect(runner.getStatus().lastError).toBe('ValueError: no tensors in ./datasets');
  });

  it('gives the reason train.py tells, whatever else is written around it', async () => {
    const runner = await run(`console.log('[FAIL] Training failed: CUDA out of memory. Tried to allocate 2 GiB');
      console.error('Traceback (most recent call last):\\n  File "x"\\nSomeError: later'); process.exitCode = 1;`);
    expect(runner.getStatus()).toMatchObject({ state: 'error', lastError: 'CUDA out of memory. Tried to allocate 2 GiB', message: 'Entraînement échoué' });
    await run(`console.error('[Side-Step] Dataset and model do not match Error: ValueError: wrong tensors'); process.exitCode = 1;`);
    expect(runner.getStatus().lastError).toBe('ValueError: wrong tensors');
    await run(`console.error('[FAIL] Checkpoint to resume from not found: nowhere'); process.exitCode = 1;`);
    expect(runner.getStatus().lastError).toBe('Checkpoint to resume from not found: nowhere');
  });

  it('gives the folder of the result, of a LoRA and of a LoKr', async () => {
    for (const kind of ['LoRA', 'LoKR']) {
      const runner = await run(`console.log('[OK] Training complete! ${kind} saved to my output/final\\n     For inference, set your LoRA path to: my output/final');`);
      expect(runner.getStatus()).toMatchObject({ state: 'completed', outputPath: 'my output/final' });
    }
  });

  it.skipIf(process.platform === 'win32')('stopped, it is running until it has ended, by force if it must', async () => {
    writeFileSync(path.join(dir, 'train.py'), "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('up');");
    const { trainingRunner } = await import('./training-runner.js');
    trainingRunner.killAfterMs = 300;
    const finished = new Promise<void>((resolve) => trainingRunner.onFinish(resolve));
    trainingRunner.start({} as any, process.execPath, dir);
    while (!trainingRunner.getStatus().log.includes('up')) await new Promise((r) => setTimeout(r, 10));
    expect(trainingRunner.stop()).toBe(true);
    expect(trainingRunner.isRunning()).toBe(true);
    expect(trainingRunner.getStatus().stopping).toBe(true);
    expect(() => trainingRunner.start({} as any, process.execPath, dir)).toThrow(/already/);
    await finished;
    expect(trainingRunner.getStatus()).toMatchObject({ state: 'stopped', stopping: false, lastError: null });
  }, 5000);

  it('does not call a listener twice, nor one registered for an earlier run', async () => {
    const { trainingRunner } = await import('./training-runner.js');
    let calls = 0;
    trainingRunner.onFinish(() => { calls++; });
    await run('console.log("one");');
    await run('console.log("two");');
    expect(calls).toBe(1);
  });
});
