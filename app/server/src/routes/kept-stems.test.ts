// @vitest-environment node
// The same audio separated twice, or turned into MIDI twice, is worked on once: real routes and folder, stand-in scripts.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const seen = vi.hoisted(() => ({ dir: '', runs: [] as string[], model: '04573f0d' }));
vi.mock('../config/index.js', () => ({ config: {
  demucsStaging: { get dir() { return path.join(seen.dir, 'kept'); }, maxBytes: 1e9 }, pipeline: { pythonPath: 'python' },
  demucs: { pythonPath: 'python', scriptPath: 'demucs_separate.py', timeoutMs: 1000 },
  basicPitch: { serverDir: '', scriptPath: 'basic_pitch_convert.py', timeoutMs: 1000 },
} }));
vi.mock('../services/stem-card.js', () => ({
  demucsPythons: () => ['python'], firstDevice: () => 'cpu',
  separateWithFallback: (_pythons: string[], run: (python: string, device: string) => unknown) => run('python', 'cpu'),
  runDemucsScript: async ({ args }: { args: string[] }) => {
    const [, , out, mode] = args;
    seen.runs.push(mode);
    mkdirSync(out, { recursive: true });
    const names = mode === '2' ? ['vocals', 'instrumental', 'voice'] : mode === 'voice' ? ['vocals'] : ['drums', 'vocals'];
    const stems: Record<string, string> = {};
    for (const name of names) { stems[name] = path.join(out, `${name}.wav`); writeFileSync(stems[name], `${mode}:${name}`); }
    const { voice, ...shown } = stems;
    return { success: true, model: seen.model, elapsedSeconds: 7, device: 'cuda', stems: shown, ...(voice ? { voice } : {}), wordless: [[1, 2]] };
  },
}));
vi.mock('../config/basicPitchPython.js', () => ({
  basicPitchPythons: () => ['python'],
  convertWithFallback: async (_p: string[], run: (python: string) => Promise<unknown>) => run('python'),
}));
vi.mock('child_process', async () => {
  const { EventEmitter } = await import('node:events');
  return { spawn: (_cmd: string, args: string[]) => {
    seen.runs.push(args.includes('--voice') ? 'midi-voice' : 'midi');
    const proc: any = new EventEmitter();
    proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter(); proc.kill = () => {};
    setTimeout(() => { writeFileSync(args[2], 'MThd'); proc.stdout.emit('data', '{"success":true,"noteCount":3}\n'); proc.emit('close', 0); }, 5);
    return proc;
  } };
});

let server: Server;
let base = '';
beforeAll(async () => {
  seen.dir = mkdtempSync(path.join(os.tmpdir(), 'kept-route-'));
  const demucs = (await import('./demucs.js')).default;
  const midi = (await import('./midi.js')).default;
  server = await new Promise<Server>((done) => { const s = express().use('/api/demucs', demucs).use('/api/midi', midi).listen(0, () => done(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); rmSync(seen.dir, { recursive: true, force: true }); });
beforeEach(() => { seen.runs = []; });

const separate = async (audio: string, stems: string, words?: number[]) => {
  const form = new FormData();
  form.append('audio', new Blob([audio]), 'a.mp3');
  form.append('stems', stems);
  if (words) form.append('words', JSON.stringify(words));
  return (await fetch(`${base}/api/demucs/separate`, { method: 'POST', body: form })).json() as Promise<any>;
};
const read = async (url: string) => (await fetch(base + url)).text();

describe('a separation already made', () => {
  it('is given again, at once', async () => {
    const first = await separate('song', '4');
    const second = await separate('song', '4');
    expect(seen.runs).toEqual(['4']);
    expect(second.stems).toEqual(first.stems);
    expect(first.elapsedSeconds).toBe(7);
    expect(second.elapsedSeconds).toBe(0);
    expect(await read(second.stems.vocals)).toBe('4:vocals');
  });

  it('is made for another audio, another choice, other sung words', async () => {
    await separate('other', '4');
    await separate('other', '6');
    await separate('other', '2', [1]);
    await separate('other', '2', [1, 5]);
    expect(seen.runs).toEqual(['4', '6', '2', '2']);
    expect((await separate('other', '2', [1])).wordless).toEqual([[1, 2]]);
    expect(seen.runs).toHaveLength(4);
  });

  it('voice and instrumental also gives the voice alone that the score asks for, whole', async () => {
    const both = await separate('duet', '2', [1]);
    expect(Object.keys(both.stems)).toEqual(['vocals', 'instrumental']);
    const alone = await separate('duet', 'voice');
    expect(seen.runs).toEqual(['2']);
    expect(Object.keys(alone.stems)).toEqual(['vocals']);
    expect(await read(alone.stems.vocals)).toBe('2:voice');
  });

  it('by the lesser model (the right one could not be fetched) is not kept', async () => {
    seen.model = 'htdemucs';
    await separate('offline', 'voice');
    seen.model = '04573f0d';
    await separate('offline', 'voice');
    expect(seen.runs).toEqual(['voice', 'voice']);
  });
});

describe('a MIDI conversion already made', () => {
  const convert = async (audio: string, voice = false) => {
    const form = new FormData();
    form.append('audio', new Blob([audio]), 'a.wav');
    if (voice) form.append('voice', '1');
    const res = await fetch(`${base}/api/midi/convert`, { method: 'POST', body: form });
    return [res.headers.get('content-type'), await res.text()];
  };
  it('is given again, the voice apart from the rest', async () => {
    const first = await convert('stem');
    expect(await convert('stem')).toEqual(first);
    expect(first).toEqual(['audio/midi', 'MThd']);
    await convert('stem', true);
    expect(seen.runs).toEqual(['midi', 'midi-voice']);
  });
});
