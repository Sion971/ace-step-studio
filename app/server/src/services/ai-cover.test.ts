// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { AiCoverEngine, AiCoverError, coverIdleMsFromEnv } from './ai-cover.js';
import { work } from './work.js';

describe('coverIdleMsFromEnv', () => {
  it('defaults to 3 minutes', () => {
    expect(coverIdleMsFromEnv({})).toBe(180_000);
    expect(coverIdleMsFromEnv({ ACESTEP_COVER_IDLE_S: '' })).toBe(180_000);
  });
  it('reads seconds', () => {
    expect(coverIdleMsFromEnv({ ACESTEP_COVER_IDLE_S: '30' })).toBe(30_000);
    expect(coverIdleMsFromEnv({ ACESTEP_COVER_IDLE_S: '7.5' })).toBe(7_500);
  });
  it('ignores values that are too small or not numbers', () => {
    expect(coverIdleMsFromEnv({ ACESTEP_COVER_IDLE_S: '1' })).toBe(180_000);
    expect(coverIdleMsFromEnv({ ACESTEP_COVER_IDLE_S: 'abc' })).toBe(180_000);
    expect(coverIdleMsFromEnv({ ACESTEP_COVER_IDLE_S: '-30' })).toBe(180_000);
  });
});

/** A stand-in for cover_worker.py: same line protocol, behaviour chosen by the first word of the prompt. */
const FAKE_WORKER = `
const rl = require('readline').createInterface({ input: process.stdin });
let loaded = false;
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
rl.on('line', (line) => {
  const req = JSON.parse(line);
  if (req.prompt.startsWith('nocuda')) { send({ id: req.id, ok: false, error: 'no CUDA GPU available for local covers' }); return; }
  if (!loaded) { send({ event: 'loading' }); loaded = true; send({ event: 'ready' }); }
  if (req.prompt.startsWith('black')) { send({ id: req.id, ok: false, error: 'the model returned a black image' }); return; }
  if (req.prompt.startsWith('die')) process.exit(3);
  if (req.prompt.startsWith('slow')) { setTimeout(() => send({ id: req.id, ok: true, mime: 'image/jpeg', data: Buffer.from('slow').toString('base64') }), 400); return; }
  send({ id: req.id, ok: true, mime: 'image/jpeg', data: Buffer.from('JPEG:' + req.prompt + ':' + req.seed + ':' + process.pid).toString('base64') });
});
`;

describe('AiCoverEngine', () => {
  let dir: string;
  let engine: AiCoverEngine;

  const make = (over: Partial<ConstructorParameters<typeof AiCoverEngine>[0]> = {}) => {
    dir = mkdtempSync(path.join(tmpdir(), 'aicover-'));
    const script = path.join(dir, 'worker.cjs');
    writeFileSync(script, FAKE_WORKER);
    engine = new AiCoverEngine({
      command: () => ({ command: process.execPath, args: [script] }),
      isCpuMode: () => false,
      idleMs: 60_000,
      ...over,
    });
    return engine;
  };

  afterEach(() => {
    engine?.shutdown();
    if (dir) rmSync(dir, { recursive: true, force: true });
    delete process.env.COVER_AI;
  });

  it('generates an image and keeps one worker for the following requests', async () => {
    make();
    const a = await engine.generate({ prompt: 'one', seed: 7 });
    const b = await engine.generate({ prompt: 'two', seed: 8 });
    expect(a.mimeType).toBe('image/jpeg');
    const [textA, textB] = [a.buffer.toString(), b.buffer.toString()];
    expect(textA).toMatch(/^JPEG:one:7:\d+$/);
    expect(textB).toMatch(/^JPEG:two:8:\d+$/);
    expect(textA.split(':')[3]).toBe(textB.split(':')[3]);
  });

  it('stopped in the middle of a cover: the card is given back at once, and those waiting behind do not start it again', async () => {
    make();
    const refused = [engine.generate({ prompt: 'slow', seed: 1 }), engine.generate({ prompt: 'next', seed: 2 })].map((p) => p.catch((e) => e));
    await new Promise((r) => setTimeout(r, 100));
    expect(work.isCardHeld()).toBe(true);
    engine.shutdown();
    const errors = await Promise.race([Promise.all(refused), new Promise<string>((r) => setTimeout(() => r('still waiting'), 300))]);
    expect(errors).toEqual([expect.any(AiCoverError), expect.any(AiCoverError)]);
    expect(work.isCardHeld()).toBe(false);
    expect(engine.status().available).toBe(true); // stopped, not broken
    expect((await engine.generate({ prompt: 'after', seed: 3 })).buffer.toString()).toMatch(/^JPEG:after/);
  });

  it('serves concurrent requests one after the other', async () => {
    make();
    const results = await Promise.all([1, 2, 3].map((n) => engine.generate({ prompt: `p${n}`, seed: n })));
    expect(results.map((r) => r.buffer.toString().split(':')[1])).toEqual(['p1', 'p2', 'p3']);
  });

  it('is unavailable in processor mode, without starting anything', async () => {
    make({ isCpuMode: () => true });
    expect(engine.status()).toEqual({ available: false, reason: 'cpu-mode' });
    await expect(engine.generate({ prompt: 'x', seed: 1 })).rejects.toMatchObject({ code: 'cpu-mode' });
  });

  it('is unavailable on a small card in stream mode, without starting anything', async () => {
    make({ isSmallGpu: () => true });
    expect(engine.status()).toEqual({ available: false, reason: 'small-gpu' });
    await expect(engine.generate({ prompt: 'x', seed: 1 })).rejects.toMatchObject({ code: 'small-gpu' });
  });

  it('can be switched off with COVER_AI=off', () => {
    make();
    process.env.COVER_AI = 'off';
    expect(engine.status()).toEqual({ available: false, reason: 'disabled' });
  });

  it('is unavailable when the worker cannot be found', () => {
    make({ command: () => null });
    expect(engine.status().available).toBe(false);
    expect(engine.status().reason).toBe('unavailable');
  });

  it('remembers a start failure instead of retrying on every song', async () => {
    make();
    await expect(engine.generate({ prompt: 'nocuda', seed: 1 })).rejects.toBeInstanceOf(AiCoverError);
    const st = engine.status();
    expect(st.available).toBe(false);
    expect(st.detail).toContain('no CUDA');
    await expect(engine.generate({ prompt: 'again', seed: 2 })).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('retries after the waiting time', async () => {
    make({ retryAfterMs: 1 });
    await expect(engine.generate({ prompt: 'nocuda', seed: 1 })).rejects.toBeInstanceOf(AiCoverError);
    await new Promise((r) => setTimeout(r, 10));
    const r = await engine.generate({ prompt: 'fine', seed: 3 });
    expect(r.buffer.toString()).toContain('JPEG:fine');
  });

  it('does not remember a single bad image once the model is loaded', async () => {
    make();
    await engine.generate({ prompt: 'warm', seed: 1 });
    await expect(engine.generate({ prompt: 'black', seed: 2 })).rejects.toMatchObject({ code: 'failed' });
    expect(engine.status().available).toBe(true);
    const r = await engine.generate({ prompt: 'ok', seed: 3 });
    expect(r.buffer.toString()).toContain('JPEG:ok');
  });

  it('reports a worker that dies and starts a new one for the next request', async () => {
    make();
    await engine.generate({ prompt: 'warm', seed: 1 });
    await expect(engine.generate({ prompt: 'die', seed: 2 })).rejects.toMatchObject({ code: 'failed' });
    const r = await engine.generate({ prompt: 'back', seed: 3 });
    expect(r.buffer.toString()).toContain('JPEG:back');
  });
  it('holds the card while a cover is being made, for every queued one, and also after a failure', async () => {
    const e = make();
    expect(work.isCardHeld()).toBe(false);
    const a = e.generate({ prompt: 'slow a', seed: 1 });
    const b = e.generate({ prompt: 'black b', seed: 2 });
    expect(work.cardHolders()).toEqual(['cover']);
    await a;
    expect(work.isCardHeld()).toBe(true);
    await expect(b).rejects.toBeInstanceOf(AiCoverError);
    expect(work.busy()).toBe(false);
  });
});
