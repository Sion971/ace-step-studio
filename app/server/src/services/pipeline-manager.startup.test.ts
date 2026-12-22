// @vitest-environment node
//
// The "Startup timeout ... pipeline still loading" warning belongs to an engine that is still starting. It used to fire five
// minutes after the launch whatever had happened since (engine ready, then stopped for a LoRA training).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mkdtempSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

describe('pipelineManager start-up delay', () => {
  let root: string;
  let manager: any;
  let warn: ReturnType<typeof vi.spyOn>;
  const savedEnv = { ...process.env };

  const fakeEngine = () => {
    const proc: any = new EventEmitter();
    proc.pid = 4242;
    proc.stdout = new EventEmitter();
    proc.kill = vi.fn();
    return proc;
  };

  const load = async (proc: any) => {
    vi.resetModules();
    vi.doMock('child_process', async (orig: any) => ({ ...(await orig()), spawn: vi.fn(() => proc), execSync: vi.fn() }));
    ({ pipelineManager: manager } = await import('./pipeline-manager.js'));
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  };

  beforeEach(() => {
    vi.useFakeTimers();
    root = mkdtempSync(path.join(tmpdir(), 'pm-st-'));
    mkdirSync(path.join(root, 'ACE-Step-1.5'), { recursive: true });
    Object.assign(process.env, { ACESTEP_PATH: path.join(root, 'ACE-Step-1.5'), PYTHON_PATH: process.execPath, NO_AUTO_BROWSER: 'true' });
  });
  afterEach(() => {
    manager?.stopHealthCheck();
    vi.useRealTimers();
    vi.doUnmock('child_process');
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
    rmSync(root, { recursive: true, force: true });
  });

  // Nothing in the Studio uses the engine's Gradio page: the engine serves its JSON routes alone, unless the page is asked for.
  it('starts the engine without its page, or with it on ENGINE_PAGE=true', async () => {
    const argsOfStart = async () => {
      const proc = fakeEngine();
      await load(proc);
      void manager.start();
      await vi.advanceTimersByTimeAsync(1_000);
      const { spawn } = await import('child_process');
      const args = vi.mocked(spawn).mock.calls[0][1] as string[];
      proc.stdout.emit('data', Buffer.from('Running on local URL:  http://127.0.0.1:8001\n'));
      manager.stopHealthCheck();
      return args;
    };
    delete process.env.ENGINE_PAGE;
    expect(await argsOfStart()).toContain('--no-page');
    process.env.ENGINE_PAGE = 'true';
    const withPage = await argsOfStart();
    expect(withPage).not.toContain('--no-page');
    expect(withPage).toContain('--enable-api');
  });

  it('gives the page its own packages, and never to the engine alone', async () => {
    // Gradio is installed apart (gradio-page.py): page-packages goes before the engine's .venv, for the page only.
    const packages = path.join(root, 'page-packages');
    const pythonPath = async () => {
      await load(fakeEngine());
      return manager.engineSpawnOptions(path.join(root, 'ACE-Step-1.5')).env.PYTHONPATH;
    };
    delete process.env.PYTHONPATH;
    mkdirSync(packages);
    delete process.env.ENGINE_PAGE;
    expect(await pythonPath()).toBeUndefined();
    process.env.ENGINE_PAGE = 'true';
    expect(await pythonPath()).toBe(packages);
    process.env.PYTHONPATH = '/mine';
    expect(await pythonPath()).toBe(`${packages}${path.delimiter}/mine`);
  });

  it('still warns when the engine really is too slow to start', async () => {
    await load(fakeEngine());
    const started = manager.start();
    await vi.advanceTimersByTimeAsync(300_001);
    await started;
    expect(warn.mock.calls.some((c: unknown[]) => String(c[0]).includes('Startup timeout'))).toBe(true);
  });

  it('says nothing once the engine was stopped for a training before the delay ran out', async () => {
    const proc = fakeEngine();
    await load(proc);
    const started = manager.start();
    await vi.advanceTimersByTimeAsync(1_000);
    const stopped = manager.stopForTraining(); // waits for the engine to exit
    proc.emit('exit', 1, null);
    await stopped;
    await started;
    await vi.advanceTimersByTimeAsync(400_000);
    expect(warn.mock.calls.some((c: unknown[]) => String(c[0]).includes('Startup timeout'))).toBe(false);
  });

  it('says nothing when the engine exits by itself', async () => {
    const proc = fakeEngine();
    await load(proc);
    manager.scheduleRestart = vi.fn();
    const started = manager.start();
    await vi.advanceTimersByTimeAsync(1_000);
    proc.emit('exit', 1, null);
    await started;
    await vi.advanceTimersByTimeAsync(400_000);
    expect(warn.mock.calls.some((c: unknown[]) => String(c[0]).includes('Startup timeout'))).toBe(false);
  });
});
