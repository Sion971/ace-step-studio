// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BenchmarkError, BenchmarkRunner, parseAcemusicReport, type BenchDeps } from './benchmark.js';
import { FLASH_SUITE_V3 } from './benchmark-suite.js';

const report = (over: Record<string, unknown> = {}) => ({
  schema: 2, id: 'abc', version: '0.1.2', status: 'complete', finished_at: 1797210897,
  device: { gpu: { name: 'NVIDIA GeForce RTX 5060', total_mib: 7759 } },
  suite: { version: 3, name: 'Reference songs (4)', samples: FLASH_SUITE_V3.map((s) => ({ ...s, example_id: 'x', index: 0 })) },
  rows: [{
    precision: 'MXFP8', mode: 'stream',
    memory: { peak_device_used_mib: 7326 },
    samples: [
      { id: '01', status: 'ok', audio_seconds: 192.96, generation_seconds: 117.34, first_pcm_seconds: 40.09, ar_seconds: 112.16, dit_seconds: 31.7, decoder_seconds: 14.8 },
      { id: '03', status: 'ok', audio_seconds: 192, generation_seconds: 109.9, first_pcm_seconds: 37.7 },
    ],
    summary: { mean_seconds: 111.03, realtime: 1.744 },
  }],
  ...over,
});

describe('reading an ACE Music report', () => {
  it('keeps the card, the songs with their speed, the summary and the suite', () => {
    const ref = parseAcemusicReport(report(), 'acemusic-profile-abc.json');
    expect(ref.card).toEqual({ name: 'NVIDIA GeForce RTX 5060', totalMib: 7759 });
    expect(ref.songs[0]).toEqual({ id: '01', audioSeconds: 192.96, seconds: 117.34, firstAudioSeconds: 40.09, speed: 192.96 / 117.34,
      stages: { lmSeconds: 112.16, ditSeconds: 31.7, vaeSeconds: 14.8 } });
    expect(ref.summary).toEqual({ meanSeconds: 111.03, speed: 1.744, peakVramMib: 7326 });
    expect(ref.suite.map((s) => s.id)).toEqual(['01', '03', '07', '10']);
    expect(ref.suite[3]).toMatchObject({ kind: 'instrumental', seed: 20261289 });
    expect(ref.label).toContain('MXFP8');
  });

  it('refuses a file that is not an ACE Music report, or one without results', () => {
    expect(() => parseAcemusicReport({ hello: 1 }, 'x.json')).toThrow(BenchmarkError);
    expect(() => parseAcemusicReport(report({ rows: [] }), 'x.json')).toThrow(BenchmarkError);
    expect(() => parseAcemusicReport('nope', 'x.json')).toThrow(BenchmarkError);
  });
});

describe('the benchmark runner', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  function harness(opts: { fail?: string[]; vram?: number[]; queuedPolls?: number; busyPolls?: number; times?: number[]; onPoll?: () => void } = {}) {
    const dir = mkdtempSync(path.join(tmpdir(), 'bench-'));
    dirs.push(dir);
    let clock = 1_000_000;
    const sent: Record<string, unknown>[] = [];
    const removed: string[] = [];
    const jobFilesRemoved: string[] = [];
    let queued = opts.queuedPolls ?? 0;
    let busy = opts.busyPolls ?? 0;
    const idleChecks: number[] = [];
    const vram = [...(opts.vram ?? [1000, 6000, 5000])];
    const deps: BenchDeps = {
      dir,
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
      pollMs: 1000,
      songTimeoutMs: 60_000,
      generate: async (params) => { sent.push(params as unknown as Record<string, unknown>); return { jobId: `job${sent.length}` }; },
      status: async (jobId) => {
        const song = sent[Number(jobId.slice(3)) - 1];
        opts.onPoll?.();
        if (queued > 0) { queued -= 1; clock += 4000; return { status: 'queued' }; } // waiting behind another job: not counted
        const extra = opts.times ? opts.times.shift()! * 1000 - 1000 : 9000;
        clock += extra; // 10 s of generation per song unless told otherwise
        if (opts.fail?.includes(String(song.seed))) return { status: 'failed', error: 'CUDA error' };
        return { status: 'succeeded', result: { audioUrls: [`/audio/${jobId}_0.flac`], duration: 30, status: 'ok', stages: { lmSeconds: 5, ditSeconds: 3, vaeSeconds: 1 } } };
      },
      cleanup: () => {},
      removeAudio: async (url) => { removed.push(url); },
      readVramMib: async () => (vram.length ? vram.shift()! : null),
      engineIdle: async () => { idleChecks.push(clock); if (busy > 0) { busy -= 1; return false; } return true; },
      removeJobFiles: async (jobId) => { jobFilesRemoved.push(jobId); },
    };
    return { runner: new BenchmarkRunner(deps), sent, removed, dir, jobFilesRemoved, idleChecks };
  }
  const start = (runner: BenchmarkRunner, songs = FLASH_SUITE_V3.slice(0, 2), repeats = 1) =>
    runner.start({ repeats, songs, settings: { inferenceSteps: 8, guidanceScale: 0, shift: 3, useAdg: false, thinking: true }, model: 'acestep-v15-turbo', vae: 'official', lm: { model: 'acestep-5Hz-lm-1.7B', backend: 'pt' }, card: null });

  it('plays each song with its seed, the settings, the LM choosing the duration, and removes the audio', async () => {
    const h = harness();
    await start(h.runner).done;
    expect(h.sent).toHaveLength(2);
    expect(h.sent[0]).toMatchObject({ customMode: true, style: FLASH_SUITE_V3[0].caption, lyrics: FLASH_SUITE_V3[0].lyrics, seed: 20261128,
      randomSeed: false, thinking: true, batchSize: 1, audioFormat: 'flac', inferenceSteps: 8, shift: 3, vocalLanguage: 'en', instrumental: false });
    expect(h.sent[0].duration).toBeUndefined();
    expect(h.removed).toEqual(['/audio/job1_0.flac', '/audio/job2_0.flac']);
  });

  it('records each song, the mean and the peak card memory, and keeps the run on the disk', async () => {
    const h = harness();
    const run = await start(h.runner).done;
    expect(run.status).toBe('complete');
    expect(run.songs[0]).toMatchObject({ id: '01', status: 'ok', audioSeconds: 30, seconds: 10, speed: 3 });
    expect(run.summary).toMatchObject({ meanSeconds: 10, meanSpeed: 3, succeeded: 2 });
    expect(run.summary!.peakVramMib).toBe(6000);
    const files = readdirSync(path.join(h.dir)).filter((f) => f.startsWith('run-'));
    expect(files).toHaveLength(1);
    expect(JSON.parse(readFileSync(path.join(h.dir, files[0]), 'utf8')).songs).toHaveLength(2);
    expect(h.runner.listRuns()[0]).toMatchObject({ id: run.id, model: 'acestep-v15-turbo', vae: 'official', status: 'complete', lm: { model: 'acestep-5Hz-lm-1.7B', backend: 'pt' } });
  });

  it('marks a failed song and goes on with the next', async () => {
    const h = harness({ fail: ['20261128'] });
    const run = await start(h.runner).done;
    expect(run.songs.map((s) => s.status)).toEqual(['failed', 'ok']);
    expect(run.songs[0].error).toBe('CUDA error');
    expect(run.summary).toMatchObject({ succeeded: 1, meanSeconds: 10 });
  });

  it('refuses a second run while one is under way, and stops after the song in progress', async () => {
    const h = harness();
    const first = start(h.runner, FLASH_SUITE_V3.slice());
    expect(h.runner.isRunning()).toBe(true);
    expect(() => start(h.runner)).toThrow(BenchmarkError);
    h.runner.stop();
    const run = await first.done;
    expect(run.status).toBe('stopped');
    expect(run.songs.length).toBeLessThan(4);
    expect(h.runner.isRunning()).toBe(false);
  });

  it('counts a song from the moment the engine works on it, not while it waits in the queue', async () => {
    const h = harness({ queuedPolls: 3 });
    const run = await start(h.runner, FLASH_SUITE_V3.slice(0, 1)).done;
    expect(run.songs[0].seconds).toBe(10);
  });

  it('after a failed song, waits for the engine to be free and removes the files the job may still write', async () => {
    const h = harness({ fail: ['20261128'], busyPolls: 2 });
    await start(h.runner).done;
    expect(h.idleChecks.length).toBeGreaterThanOrEqual(3);
    expect(h.jobFilesRemoved).toEqual(['job1']);
  });

  it('records the language model in use with the run', async () => {
    const h = harness();
    const run = await start(h.runner, FLASH_SUITE_V3.slice(0, 1)).done;
    expect(run.lm).toEqual({ model: 'acestep-5Hz-lm-1.7B', backend: 'pt' });
    expect(h.sent[0]).toMatchObject({ thinking: true });
  });

  it('lists a run cut off by a restart (still "running" on the disk) as stopped', async () => {
    const h = harness();
    const run = await start(h.runner, FLASH_SUITE_V3.slice(0, 1)).done;
    const file = path.join(h.dir, `run-${run.id}.json`);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...saved, status: 'running' }));
    const again = new BenchmarkRunner({ dir: h.dir } as BenchDeps);
    expect(again.listRuns()[0].status).toBe('stopped');
    expect(again.getRun(run.id)!.status).toBe('stopped');
  });

  it('plays each song as many times as asked and keeps the median, with every pass and its stages', async () => {
    const h = harness({ times: [12, 10, 30] });
    const run = await start(h.runner, FLASH_SUITE_V3.slice(0, 1), 3).done;
    expect(h.sent).toHaveLength(3);
    expect(h.sent.every((p) => p.seed === 20261128)).toBe(true);
    const song = run.songs[0];
    expect(song.passes!.map((p) => p.seconds)).toEqual([12, 10, 30]);
    expect(song).toMatchObject({ status: 'ok', seconds: 12, speed: 30 / 12, stages: { lmSeconds: 5, ditSeconds: 3, vaeSeconds: 1 } });
    expect(run.repeats).toBe(3);
  });

  it('is complete, not stopped, when Stop comes during the last song', async () => {
    let runner: BenchmarkRunner | null = null;
    const h = harness({ onPoll: () => runner?.stop() });
    runner = h.runner;
    const run = await start(h.runner, FLASH_SUITE_V3.slice(0, 1)).done;
    expect(run.songs).toHaveLength(1);
    expect(run.status).toBe('complete');
  });

  it('plays all the passes of the song under way when Stop comes ("Stop after this song")', async () => {
    let runner: BenchmarkRunner | null = null;
    const h = harness({ onPoll: () => runner?.stop() });
    runner = h.runner;
    const run = await start(h.runner, FLASH_SUITE_V3.slice(0, 1), 3).done;
    expect(run.songs[0].passes).toHaveLength(3);
    expect(run.status).toBe('complete');
  });

  it('takes the whole record of the median pass, so that its numbers belong together', async () => {
    const h = harness({ times: [12, 10] });
    const run = await start(h.runner, FLASH_SUITE_V3.slice(0, 1), 2).done;
    expect(run.songs[0]).toMatchObject({ seconds: 10, speed: 3, audioSeconds: 30 });
  });

  it('is stopped when Stop comes before the last song', async () => {
    let runner: BenchmarkRunner | null = null;
    const h = harness({ onPoll: () => runner?.stop() });
    runner = h.runner;
    const run = await start(h.runner, FLASH_SUITE_V3.slice(0, 2)).done;
    expect(run.songs).toHaveLength(1);
    expect(run.status).toBe('stopped');
  });

  it('keeps the imported reference and gives it back after a restart', () => {
    const h = harness();
    h.runner.saveReference(parseAcemusicReport(report(), 'acemusic-profile-abc.json'));
    expect(existsSync(path.join(h.dir, 'reference.json'))).toBe(true);
    const again = new BenchmarkRunner({ ...({} as BenchDeps), dir: h.dir } as BenchDeps);
    expect(again.reference()?.id).toBe('abc');
    expect(again.suite().map((s) => s.id)).toEqual(['01', '03', '07', '10']);
  });

  it('uses the embedded Flash suite when no reference was imported', () => {
    expect(harness().runner.suite()).toEqual(FLASH_SUITE_V3);
  });
});
