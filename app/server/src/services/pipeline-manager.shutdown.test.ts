// @vitest-environment node
//
// Stopping the engine waits until it is really gone: the Studio exits right after shutdown(), so a SIGKILL planned "in 5 s"
// was never sent and an engine stuck in CUDA kept the card. A training started after stopForTraining() needs the memory too.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mkdtempSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

describe('pipelineManager.shutdown / stopForTraining', () => {
  let root: string;
  let manager: any;
  const savedEnv = { ...process.env };
  const platform = process.platform;

  const load = async () => {
    vi.resetModules();
    ({ pipelineManager: manager } = await import('./pipeline-manager.js'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  };

  const fakeProcess = () => {
    const proc: any = new EventEmitter();
    proc.pid = 4242;
    proc.exitCode = null;
    proc.signalCode = null;
    proc.kill = vi.fn();
    return proc;
  };

  const settled = (p: Promise<unknown>) => {
    const state = { done: false };
    void p.then(() => { state.done = true; });
    return state;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(process, 'platform', { value: 'linux' });
    root = mkdtempSync(path.join(tmpdir(), 'pm-shutdown-'));
    mkdirSync(path.join(root, 'ACE-Step-1.5', 'checkpoints'), { recursive: true });
    Object.assign(process.env, { ACESTEP_PATH: path.join(root, 'ACE-Step-1.5'), NO_AUTO_BROWSER: 'true' });
  });

  afterEach(() => {
    manager?.stopHealthCheck();
    Object.defineProperty(process, 'platform', { value: platform });
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
    rmSync(root, { recursive: true, force: true });
  });

  it('waits for the engine to exit after SIGTERM, and sends no SIGKILL then', async () => {
    await load();
    const proc = fakeProcess();
    manager.process = proc;
    const done = settled(manager.shutdown());
    await vi.advanceTimersByTimeAsync(1000);
    expect(proc.kill).toHaveBeenCalledWith('SIGTERM');
    expect(done.done).toBe(false);

    proc.exitCode = 0;
    proc.emit('exit', 0, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(done.done).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(proc.kill).not.toHaveBeenCalledWith('SIGKILL');
  });

  it('sends SIGKILL to an engine that ignores SIGTERM, before shutdown() returns', async () => {
    await load();
    const proc = fakeProcess();
    manager.process = proc;
    const done = settled(manager.shutdown());
    await vi.advanceTimersByTimeAsync(4900);
    expect(proc.kill).not.toHaveBeenCalledWith('SIGKILL');
    expect(done.done).toBe(false);

    await vi.advanceTimersByTimeAsync(200);
    expect(proc.kill).toHaveBeenCalledWith('SIGKILL');
    proc.emit('exit', null, 'SIGKILL');
    await vi.advanceTimersByTimeAsync(0);
    expect(done.done).toBe(true);
  });

  it('a second Ctrl+C waits for the engine too, and SIGKILL still comes', async () => {
    await load();
    const proc = fakeProcess();
    manager.process = proc;
    void manager.shutdown();
    await vi.advanceTimersByTimeAsync(1000);
    const again = settled(manager.shutdown()); // the Studio exits once it is done
    await vi.advanceTimersByTimeAsync(1000);
    expect(again.done).toBe(false);
    await vi.advanceTimersByTimeAsync(3100);
    expect(proc.kill).toHaveBeenCalledWith('SIGKILL');
    proc.emit('exit', null, 'SIGKILL');
    await vi.advanceTimersByTimeAsync(0);
    expect(again.done).toBe(true);
  });

  it('never hangs: returns a few seconds after SIGKILL even without an exit event', async () => {
    await load();
    const proc = fakeProcess();
    manager.process = proc;
    const done = settled(manager.shutdown());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(done.done).toBe(true);
  });

  it('stopForTraining also waits for the engine to be gone', async () => {
    await load();
    const proc = fakeProcess();
    manager.process = proc;
    const done = settled(manager.stopForTraining());
    await vi.advanceTimersByTimeAsync(100);
    expect(done.done).toBe(false);
    proc.emit('exit', 0, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(done.done).toBe(true);
  });
});
