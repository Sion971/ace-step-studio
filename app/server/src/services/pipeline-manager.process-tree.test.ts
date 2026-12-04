// @vitest-environment node
//
// Stopping the engine stops its children too. On Linux only the engine's own process got the signal: a child it had started
// (a worker, a compile process) was left running, holding memory or the card after the Studio or a training thought it gone.
// Real processes here: a shell stands for the engine and starts a `sleep` child. Windows already stops the whole tree
// (taskkill /T); this test runs where process groups exist.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { spawn, type ChildProcess } from 'child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

/** Running, and not a zombie waiting to be reaped. */
const alive = (pid: number) => {
  const stat = `/proc/${pid}/stat`;
  if (!existsSync(stat)) return false;
  try { return readFileSync(stat, 'utf8').split(') ')[1]?.[0] !== 'Z'; } catch { return false; }
};

const until = async (check: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await new Promise(r => setTimeout(r, 50)); }
  return check();
};

describe.runIf(process.platform === 'linux')('stopping the engine stops its children (Linux)', () => {
  let root: string;
  let manager: any;
  let engine: ChildProcess | null = null;
  let childPid = 0;
  const savedEnv = { ...process.env };

  /** A fake engine started like the real one (see the spawn options in start()), with a child that would outlive it. */
  const startEngine = async () => {
    engine = spawn('sh', ['-c', 'sleep 60 & echo $!; wait'], manager.engineSpawnOptions());
    childPid = await new Promise<number>((resolve) => {
      engine!.stdout!.once('data', (d: Buffer) => resolve(Number(String(d).trim())));
    });
    expect(alive(childPid)).toBe(true);
    manager.process = engine;
  };

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'pm-tree-'));
    mkdirSync(path.join(root, 'ACE-Step-1.5', 'checkpoints'), { recursive: true });
    Object.assign(process.env, { ACESTEP_PATH: path.join(root, 'ACE-Step-1.5'), NO_AUTO_BROWSER: 'true' });
    vi.resetModules();
    ({ pipelineManager: manager } = await import('./pipeline-manager.js'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    if (childPid && alive(childPid)) { try { process.kill(childPid, 'SIGKILL'); } catch { /* gone */ } }
    if (engine?.pid && alive(engine.pid)) { try { process.kill(engine.pid, 'SIGKILL'); } catch { /* gone */ } }
    engine = null;
    childPid = 0;
    manager?.stopHealthCheck();
    vi.restoreAllMocks();
    process.env = { ...savedEnv };
    rmSync(root, { recursive: true, force: true });
  });

  it('shutdown() leaves no child of the engine running', async () => {
    await startEngine();
    await manager.shutdown();
    expect(await until(() => !alive(childPid), 3000)).toBe(true);
  });

  it('stopForTraining() frees the children too', async () => {
    await startEngine();
    await manager.stopForTraining();
    expect(await until(() => !alive(childPid), 3000)).toBe(true);
  });
});

describe('the server stops the engine on every way out of the terminal', () => {
  // The engine leads its own session outside Windows: Ctrl+C (SIGINT) and closing the terminal (SIGHUP) reach the server
  // only, which must stop the engine itself. Read in the source: starting the whole server is not needed to check this.
  it('handles SIGINT, SIGTERM and SIGHUP with the shutdown', () => {
    const src = readFileSync(path.join(__dirname, '..', 'index.ts'), 'utf8');
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      expect(src).toContain(`process.on('${sig}', shutdown);`);
    }
  });
});

