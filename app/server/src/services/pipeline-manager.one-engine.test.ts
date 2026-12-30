// @vitest-environment node
//
// One engine at a time, whatever happens to it: crashed, frozen, slow to die, a training started meanwhile. A false engine is started in
// its place; it stays silent, dies when told, or ignores SIGTERM.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mkdtempSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

describe('one engine at a time', () => {
  let root: string;
  let manager: any;
  let engines: any[] = [];
  let dies = true;
  const savedEnv = { ...process.env };
  const alive = () => engines.filter((e) => e.exitCode === null && e.signalCode === null).length;

  const fakeEngine = () => {
    const proc: any = new EventEmitter();
    Object.assign(proc, { pid: 4000 + engines.length, exitCode: null, signalCode: null, stdout: new EventEmitter() });
    proc.die = (code: number | null, signal: string | null = null) => {
      if (proc.exitCode !== null || proc.signalCode !== null) return;
      proc.exitCode = code; proc.signalCode = signal;
      proc.emit('exit', code, signal);
    };
    proc.kill = vi.fn((signal: string) => { if (dies || signal === 'SIGKILL') setTimeout(() => proc.die(null, signal), 50); });
    engines.push(proc);
    return proc;
  };
  const ready = (proc: any) => proc.stdout.emit('data', Buffer.from('Running on local URL:  http://127.0.0.1:8001\n'));

  beforeEach(async () => {
    vi.useFakeTimers();
    engines = [];
    dies = true;
    root = mkdtempSync(path.join(tmpdir(), 'pm-one-'));
    mkdirSync(path.join(root, 'ACE-Step-1.5'), { recursive: true });
    Object.assign(process.env, { ACESTEP_PATH: path.join(root, 'ACE-Step-1.5'), PYTHON_PATH: process.execPath, NO_AUTO_BROWSER: 'true' });
    vi.resetModules();
    vi.doMock('child_process', async (orig: any) => ({ ...(await orig()), spawn: vi.fn(fakeEngine), execSync: vi.fn(() => engines.at(-1).kill('SIGKILL')) }));
    vi.doMock('./engine-port.js', () => ({ portInUse: async () => false, portHolderPid: async () => null, orphanEngineMessage: () => '' }));
    vi.doMock('./windows-block-hint.js', () => ({ findBlockedFile: async () => null, blockedFileHint: () => '', windowsBlockHint: () => null }));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('timeout')));
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
    ({ pipelineManager: manager } = await import('./pipeline-manager.js'));
    void manager.start();
    await vi.advanceTimersByTimeAsync(10);
    ready(engines[0]);
  });
  afterEach(() => {
    manager.stopHealthCheck();
    vi.useRealTimers();
    vi.doUnmock('child_process'); vi.doUnmock('./engine-port.js'); vi.doUnmock('./windows-block-hint.js');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    process.env = { ...savedEnv };
    rmSync(root, { recursive: true, force: true });
  });

  it('crashed, then a training starts: the restart planned does not come during the training', async () => {
    engines[0].die(139);
    expect(manager.getStatus().state).toBe('restarting');
    await manager.stopForTraining();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(engines).toHaveLength(1);
    expect(manager.getStatus().state).toBe('stopped');
    void manager.start(); // the training ended
    await vi.advanceTimersByTimeAsync(10);
    expect(engines).toHaveLength(2);
  });

  it('crashed, then the Studio closes: nothing is started', async () => {
    engines[0].die(139);
    await manager.shutdown();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(engines).toHaveLength(1);
  });

  it('crashed, then started by hand: the restart planned does not add a second one', async () => {
    engines[0].die(139);
    void manager.start();
    await vi.advanceTimersByTimeAsync(10);
    engines[1].stdout.emit('data', Buffer.from('Loading checkpoint\n')); // still loading when the restart was due
    await vi.advanceTimersByTimeAsync(300_000);
    expect(engines).toHaveLength(2);
    expect(alive()).toBe(1);
  });

  it.each([['dies when told', true], ['ignores SIGTERM', false]])('frozen, an engine that %s: one restart, one engine', async (_what, willDie) => {
    dies = willDie;
    manager.handleUnhealthy();
    for (let t = 0; t < 300; t++) {
      await vi.advanceTimersByTimeAsync(1000);
      expect(alive()).toBeLessThanOrEqual(1);
      if (engines.length === 2) engines[1].stdout.emit('data', Buffer.from('Loading checkpoint\n'));
    }
    expect(engines).toHaveLength(2);
    expect(manager.getStatus().restartCount).toBe(1);
    ready(engines[1]);
    expect(manager.getStatus().state).toBe('ready');
  });

  it('a training asked for while the engine was about to start: it does not start', async () => {
    engines[0].die(139);
    void manager.start();
    await manager.stopForTraining();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(engines).toHaveLength(1);
    expect(manager.getStatus().state).toBe('stopped');
  });

  it('says when no engine will come: all the restarts used up, or a training; not between two tries', async () => {
    expect(manager.stoppedFor()).toBeNull();
    for (let i = 0; i < 40 && manager.stoppedFor() === null; i++) {
      engines.at(-1).die(1);
      await vi.advanceTimersByTimeAsync(1);
      if (manager.getStatus().state === 'restarting') expect(manager.stoppedFor()).toBeNull();
      else break;
      await vi.advanceTimersByTimeAsync(300_000);
    }
    expect(manager.getStatus().state).toBe('error');
    expect(manager.stoppedFor()).toBe('failed');
    await manager.stopForTraining();
    expect(manager.stoppedFor()).toBe('training');
  });
});
