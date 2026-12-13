// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { CardUse, deviceLine, demucsPythons, firstDevice, runDemucsScript, separateWithFallback, waitForStemsBeforeGeneration, type SeparateResult } from './stem-card.js';

describe('CardUse', () => {
  it('is busy between begin and end, and wakes the waiters', async () => {
    const card = new CardUse();
    expect(card.busy()).toBe(false);
    expect(await card.whenIdle(10)).toBe(true);
    card.begin();
    expect(card.busy()).toBe(true);
    const waiting = card.whenIdle(5_000);
    card.end();
    expect(await waiting).toBe(true);
    expect(card.busy()).toBe(false);
  });

  it('counts two separations, and an extra end never goes below zero', () => {
    const card = new CardUse();
    card.begin(); card.begin(); card.end();
    expect(card.busy()).toBe(true);
    card.end(); card.end();
    expect(card.busy()).toBe(false);
    card.begin();
    expect(card.busy()).toBe(true);
  });

  it('gives up waiting after maxMs', async () => {
    const card = new CardUse();
    card.begin();
    expect(await card.whenIdle(20)).toBe(false);
  });
});

describe('waitForStemsBeforeGeneration', () => {
  it('does not wait when no separation holds the card, waits otherwise', async () => {
    const card = new CardUse();
    expect(await waitForStemsBeforeGeneration(card, 10)).toBe(true);
    card.begin();
    setTimeout(() => card.end(), 20);
    expect(await waitForStemsBeforeGeneration(card, 5_000)).toBe(true);
    card.begin();
    expect(await waitForStemsBeforeGeneration(card, 20)).toBe(false);
  });
});

describe('deviceLine', () => {
  it('reads the device line of demucs_separate.py, wherever it sits in a chunk', () => {
    expect(deviceLine('[demucs] Appareil : cuda (2.6 Go libres sur la carte)')).toBe('cuda');
    expect(deviceLine('[demucs] Modele : htdemucs\n[demucs] Appareil : cpu (DEMUCS_DEVICE=cpu)\n')).toBe('cpu');
    expect(deviceLine('[demucs] Separation en cours...')).toBeNull();
  });

  it('keeps the last device of a chunk (a fallback to the processor comes after the card)', () => {
    expect(deviceLine('[demucs] Appareil : cuda (x)\n[demucs] Appareil : cpu (carte trop pleine)')).toBe('cpu');
  });
});

describe('demucsPythons', () => {
  const engine = path.join('/s', '.venv', 'bin', 'python');
  const tools = path.join('/s', 'app', 'server', 'demucs-venv', 'bin', 'python3');

  it('tries the engine first (it has CUDA), then the audio tools environment', () => {
    expect(demucsPythons(engine, tools, () => true)).toEqual([engine, tools]);
  });

  it('skips a missing one and a duplicate', () => {
    expect(demucsPythons(engine, tools, (p) => p === tools)).toEqual([tools]);
    expect(demucsPythons(tools, tools, () => true)).toEqual([tools]);
    expect(demucsPythons(engine, tools, () => false)).toEqual([]);
  });
});

describe('firstDevice', () => {
  it('forces the processor while a generation is queued or running, else the user choice or auto', () => {
    expect(firstDevice(true, 'auto')).toBe('cpu');
    expect(firstDevice(true, undefined)).toBe('cpu');
    expect(firstDevice(false, undefined)).toBe('auto');
    expect(firstDevice(false, '')).toBe('auto');
    expect(firstDevice(false, 'cpu')).toBe('cpu');
  });
});

describe('separateWithFallback', () => {
  type Call = [string, string];
  const runner = (answers: Record<string, SeparateResult>, calls: Call[]) => async (python: string, device: string) => {
    calls.push([python, device]);
    return answers[`${python}:${device}`] ?? { success: false, error: 'unexpected call' };
  };

  it('reruns on the processor, in the same environment, when the script asks for it', async () => {
    const calls: Call[] = [];
    const result = await separateWithFallback(['engine', 'tools'], runner({
      'engine:auto': { success: false, code: 'retry-cpu', error: '1.0 Go libres' },
      'engine:cpu': { success: true, device: 'cpu' },
    }, calls), 'auto');
    expect(calls).toEqual([['engine', 'auto'], ['engine', 'cpu']]);
    expect(result.success).toBe(true);
  });

  it('moves to the next environment when Demucs cannot be imported or the script gave no answer', async () => {
    for (const code of ['no-demucs', 'no-output']) {
      const calls: Call[] = [];
      const result = await separateWithFallback(['engine', 'tools'], runner({
        'engine:auto': { success: false, code, error: 'x' },
        'tools:auto': { success: true, device: 'cpu' },
      }, calls), 'auto');
      expect(calls).toEqual([['engine', 'auto'], ['tools', 'auto']]);
      expect(result.success).toBe(true);
    }
  });

  it('keeps a real failure (no second separation)', async () => {
    const calls: Call[] = [];
    const result = await separateWithFallback(['engine', 'tools'], runner({
      'engine:cpu': { success: false, error: 'bad audio file' },
    }, calls), 'cpu');
    expect(calls).toEqual([['engine', 'cpu']]);
    expect(result.error).toBe('bad audio file');
  });

  it('says so when no environment has Demucs', async () => {
    await expect(separateWithFallback([], async () => ({ success: true }), 'auto')).rejects.toThrow(/install/);
    const last = await separateWithFallback(['engine'], async () => ({ success: false, code: 'no-demucs', error: 'x' }), 'auto');
    expect(last.code).toBe('no-demucs');
  });
});

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed = false;
  kill() { this.killed = true; return true; }
}

function launch(opts: { holdCard: boolean; timeoutMs?: number; spawnThrows?: boolean }) {
  const card = new CardUse();
  const child = new FakeChild();
  let env: NodeJS.ProcessEnv | undefined;
  const result = runDemucsScript({
    python: 'py', args: ['a'], device: opts.holdCard ? 'auto' : 'cpu', holdCard: opts.holdCard, card,
    timeoutMs: opts.timeoutMs ?? 10_000, log: () => {},
    spawnFn: (_cmd, _args, o) => {
      if (opts.spawnThrows) throw new Error('spawn EINVAL');
      env = o.env;
      return child as never;
    },
  });
  return { card, child, result, env: () => env };
}

describe('runDemucsScript', () => {
  it('holds the card until the script ends, and passes the device', async () => {
    const { card, child, result, env } = launch({ holdCard: true });
    expect(card.busy()).toBe(true);
    expect(env()?.DEMUCS_DEVICE).toBe('auto');
    child.stderr.emit('data', Buffer.from('[demucs] Appareil : cuda (2.6 Go libres)\n'));
    expect(card.busy()).toBe(true);
    child.stdout.emit('data', Buffer.from('{"success": true, "device": "cuda"}\n'));
    child.emit('close', 0);
    expect((await result).device).toBe('cuda');
    expect(card.busy()).toBe(false);
  });

  it('lets the card go as soon as the script says it runs on the processor (the line may come in two pieces)', async () => {
    const { card, child, result } = launch({ holdCard: true });
    child.stderr.emit('data', Buffer.from('[demucs] Appar'));
    expect(card.busy()).toBe(true);
    child.stderr.emit('data', Buffer.from('eil : cpu (pas de carte)\n'));
    expect(card.busy()).toBe(false);
    child.stdout.emit('data', Buffer.from('{"success": true}'));
    child.emit('close', 0);
    await result;
  });

  it('does not take the card for the processor', async () => {
    const { card, child, result, env } = launch({ holdCard: false });
    expect(card.busy()).toBe(false);
    expect(env()?.DEMUCS_DEVICE).toBe('cpu');
    child.emit('close', 0);
    expect((await result).code).toBe('no-output');
  });

  it('answers no-output when the script ends without its JSON line (a crash)', async () => {
    const { card, child, result } = launch({ holdCard: true });
    child.stdout.emit('data', Buffer.from('Segmentation fault'));
    child.emit('close', 139);
    const r = await result;
    expect(r.code).toBe('no-output');
    expect(r.error).toMatch(/Segmentation fault/);
    expect(card.busy()).toBe(false);
  });

  it('lets the card go on a process error, a timeout, and a spawn that throws', async () => {
    const a = launch({ holdCard: true });
    a.child.emit('error', new Error('ENOENT'));
    await expect(a.result).rejects.toThrow('ENOENT');
    expect(a.card.busy()).toBe(false);

    const b = launch({ holdCard: true, timeoutMs: 10 });
    await expect(b.result).rejects.toThrow(/timeout/);
    expect(b.child.killed).toBe(true);
    expect(b.card.busy()).toBe(false);

    const c = launch({ holdCard: true, spawnThrows: true });
    await expect(c.result).rejects.toThrow('EINVAL');
    expect(c.card.busy()).toBe(false);
  });
});
