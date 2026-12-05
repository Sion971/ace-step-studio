// @vitest-environment node
//
// The engine's port already taken (an engine left running after the server was killed): the server does not start a
// second engine that could only fail, it says which process to stop. A real listener holds the port here.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import net from 'net';
import { mkdtempSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

describe('pipelineManager.start with the engine port taken', () => {
  let root: string;
  let manager: any;
  let spawn: ReturnType<typeof vi.fn>;
  let held: net.Server | null = null;
  let port = 0;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    held = net.createServer();
    await new Promise<void>(r => held!.listen(0, '127.0.0.1', () => r()));
    port = (held.address() as net.AddressInfo).port;
    root = mkdtempSync(path.join(tmpdir(), 'pm-port-'));
    mkdirSync(path.join(root, 'ACE-Step-1.5'), { recursive: true });
    Object.assign(process.env, {
      ACESTEP_PATH: path.join(root, 'ACE-Step-1.5'), PYTHON_PATH: process.execPath, NO_AUTO_BROWSER: 'true', ACESTEP_PORT: String(port),
    });
    const proc: any = new EventEmitter();
    proc.pid = 4242; proc.stdout = new EventEmitter(); proc.kill = vi.fn();
    spawn = vi.fn(() => proc);
    vi.resetModules();
    vi.doMock('child_process', async (orig: any) => ({ ...(await orig()), spawn, execSync: vi.fn() }));
    ({ pipelineManager: manager } = await import('./pipeline-manager.js'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    manager?.stopHealthCheck();
    if (held) await new Promise(r => held!.close(r));
    held = null;
    vi.doUnmock('child_process');
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
    rmSync(root, { recursive: true, force: true });
  });

  it('does not start a second engine, and says what holds the port and how to stop it', async () => {
    await expect(manager.start()).rejects.toThrow(new RegExp(`Port ${port} is already taken`));
    expect(spawn).not.toHaveBeenCalled();
    const status = manager.getStatus();
    expect(status.state).toBe('error');
    expect(status.message).toMatch(/kill|fuser|taskkill|netstat/);
  });

  it('starts the engine once the port is free again', async () => {
    await expect(manager.start()).rejects.toThrow();
    await new Promise(r => held!.close(r)); held = null;
    const started = manager.start();
    await new Promise(r => setTimeout(r, 20));
    expect(spawn).toHaveBeenCalledTimes(1);
    manager.stopHealthCheck();
    void started.catch(() => {});
  });
});
