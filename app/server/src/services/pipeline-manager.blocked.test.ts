// @vitest-environment node
//
// Windows refuses a native file of the engine (Smart App Control): the engine cannot start, and starting it 40 times in a row
// only filled the terminal. The refused file is named, with what to do, and the engine is left stopped.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mkdtempSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

describe('an engine that Windows refuses to load', () => {
  let root: string;
  let manager: any;
  let engines: any[];
  let printed: string[];
  const findBlockedFile = vi.fn();
  const savedEnv = { ...process.env };
  const realPlatform = process.platform;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    root = mkdtempSync(path.join(tmpdir(), 'pm-blocked-'));
    mkdirSync(path.join(root, 'ACE-Step-1.5'), { recursive: true });
    Object.assign(process.env, { ACESTEP_PATH: path.join(root, 'ACE-Step-1.5'), PYTHON_PATH: process.execPath, NO_AUTO_BROWSER: 'true' });
    engines = [];
    printed = [];
    findBlockedFile.mockReset();
    const spawn = vi.fn(() => {
      const proc: any = new EventEmitter();
      Object.assign(proc, { pid: 4242 + engines.length, stdout: new EventEmitter(), kill: vi.fn() });
      engines.push(proc);
      return proc;
    });
    vi.doMock('child_process', async (orig: any) => ({ ...(await orig()), spawn, execSync: vi.fn() }));
    vi.doMock('./engine-port.js', async (orig: any) => ({ ...(await orig()), portInUse: async () => false }));
    vi.doMock('./windows-block-hint.js', async (orig: any) => ({ ...(await orig()), findBlockedFile }));
    ({ pipelineManager: manager } = await import('./pipeline-manager.js'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { printed.push(a.join(' ')); });
  });
  afterEach(() => {
    manager?.stopHealthCheck();
    vi.useRealTimers();
    for (const m of ['child_process', './engine-port.js', './windows-block-hint.js']) vi.doUnmock(m);
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
    rmSync(root, { recursive: true, force: true });
  });

  const crash = async () => {
    void manager.start();
    await vi.advanceTimersByTimeAsync(10);
    engines.at(-1).emit('exit', 1, null);
    await vi.advanceTimersByTimeAsync(60_000);
  };

  it('names the file, says what to do, and does not start the engine again', async () => {
    findBlockedFile.mockResolvedValue({ module: 'torch', files: ['C:\\s\\.venv\\Lib\\site-packages\\torch\\lib\\torch_cpu.dll'], exact: true });
    await crash();
    expect(engines).toHaveLength(1);
    expect(manager.getStatus()).toMatchObject({ state: 'error', restartCount: 0 });
    expect(manager.getStatus().lastError).toContain('torch_cpu.dll');
    expect(printed.join('\n')).toContain('torch\\lib\\torch_cpu.dll');
    expect(printed.join('\n')).toContain('run.bat');
    // The page shows it too: the desktop shortcut hides the terminal.
    expect(manager.getStatus().blocked).toEqual({
      module: 'torch', files: ['C:\\s\\.venv\\Lib\\site-packages\\torch\\lib\\torch_cpu.dll'], exact: true, folder: root,
    });
  });

  it('is still starting for the page while the cause is looked for, so that the page keeps asking', async () => {
    findBlockedFile.mockReturnValue(new Promise(() => {}));
    await crash();
    expect(manager.getStatus()).toMatchObject({ state: 'starting', blocked: null });
  });

  it('forgets the refusal at the next start', async () => {
    findBlockedFile.mockResolvedValue({ module: 'torch', files: ['C:\\a.dll'], exact: true });
    await crash();
    void manager.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(manager.getStatus()).toMatchObject({ state: 'starting', blocked: null });
  });

  it('says so too when Windows refuses the Python of the engine itself', async () => {
    const { spawn } = await import('child_process');
    vi.mocked(spawn).mockImplementationOnce(() => { throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' }); });
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      await expect(manager.start()).rejects.toThrow('UNKNOWN');
    } finally { Object.defineProperty(process, 'platform', { value: realPlatform }); }
    expect(manager.getStatus()).toMatchObject({ state: 'error', blocked: { files: [process.execPath], folder: root } });
  });

  it('leaves the state at error when the engine cannot be spawned for another reason', async () => {
    const { spawn } = await import('child_process');
    vi.mocked(spawn).mockImplementationOnce(() => { throw new Error('spawn EACCES'); });
    await expect(manager.start()).rejects.toThrow('EACCES');
    expect(manager.getStatus()).toMatchObject({ state: 'error', lastError: 'spawn EACCES', blocked: null });
  });

  it('starts it again after any other crash, or when the check itself fails', async () => {
    findBlockedFile.mockResolvedValue(null);
    await crash();
    expect(engines).toHaveLength(2);
    findBlockedFile.mockRejectedValue(new Error('python gone'));
    engines.at(-1).emit('exit', 1, null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(engines).toHaveLength(3);
  });

  it('does not look for a refused file when an engine that was running stops', async () => {
    void manager.start();
    await vi.advanceTimersByTimeAsync(10);
    engines[0].stdout.emit('data', Buffer.from('Running on local URL:  http://127.0.0.1:8001\n'));
    engines[0].emit('exit', 1, null);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(findBlockedFile).not.toHaveBeenCalled();
    expect(engines).toHaveLength(2);
  });

  it('leaves everything alone when the Studio is closed during the check', async () => {
    let answer: (v: unknown) => void = () => {};
    findBlockedFile.mockReturnValue(new Promise((r) => { answer = r; }));
    void manager.start();
    await vi.advanceTimersByTimeAsync(10);
    engines[0].emit('exit', 1, null);
    await vi.advanceTimersByTimeAsync(10);
    await manager.shutdown();
    answer(null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(engines).toHaveLength(1);
    expect(manager.getStatus().state).toBe('stopped');
  });
});
