// services/benchmark.ts
//
// The Tools tab's benchmark: the Studio plays the songs of ACE Music's reference suite one after the other, with their seeds,
// the model in use and the Create panel's defaults for it, and records how long each takes (and the card's memory at its
// peak). An ACE Music (Flash) report can be imported once as the reference: its songs are the ones played, and its numbers
// are shown next to the Studio's. Runs and the reference are kept in data/benchmarks/, next to the database.
//
// The songs do not enter the library: the runner drives the engine client directly (services/acestep.ts) and removes the
// engine's audio copy of each song once measured.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FLASH_SUITE_V3 } from './benchmark-suite.js';

export interface BenchSong {
  id: string;
  language: string | null;
  kind: string;
  seed: number;
  caption: string;
  lyrics: string;
}

/** The generation settings of the run, as the Create panel would use them for the model (utils/benchmarkSettings.ts). */
export interface BenchSettings {
  inferenceSteps: number;
  guidanceScale: number;
  shift: number;
  useAdg: boolean;
  dcwEnabled?: boolean;
  samplerMode?: string;
  schedulerType?: string;
  /** Whether the language model writes the plan and the audio codes (off when none is loaded, as in the Create panel). */
  thinking: boolean;
  lmTemperature?: number;
  lmCfgScale?: number;
  lmTopK?: number;
  lmTopP?: number;
  lmNegativePrompt?: string;
}

export interface BenchLm { model: string; backend: string }

/** Seconds spent in the language model, the diffusion and the audio decoding (as the engine reports them). */
export interface BenchStages { lmSeconds?: number; ditSeconds?: number; vaeSeconds?: number }

/** One pass of a song (a run can play each song several times; the song shows their median). */
export interface BenchPass { status: 'ok' | 'failed'; error?: string; audioSeconds?: number; seconds?: number; speed?: number; peakVramMib?: number; stages?: BenchStages }

export interface BenchCard { name: string; totalMib: number }

export interface SongResult {
  id: string;
  language: string | null;
  kind: string;
  status: 'ok' | 'failed';
  error?: string;
  audioSeconds?: number;
  seconds?: number;
  speed?: number;
  peakVramMib?: number;
  stages?: BenchStages;
  passes?: BenchPass[];
}

export interface RunSummary {
  succeeded: number;
  attempted: number;
  meanSeconds: number | null;
  meanSpeed: number | null;
  audioSeconds: number;
  peakVramMib: number | null;
}

export interface BenchRun {
  id: string;
  startedAt: number;
  finishedAt?: number;
  status: 'running' | 'complete' | 'stopped';
  model: string;
  vae: string;
  lm: BenchLm | null;
  card: BenchCard | null;
  settings: BenchSettings;
  total: number;
  /** How many times each song is played; the table shows the median. */
  repeats: number;
  songs: SongResult[];
  summary?: RunSummary;
}

export interface RunListing {
  id: string;
  startedAt: number;
  status: BenchRun['status'];
  model: string;
  vae: string;
  lm?: BenchLm | null;
  summary?: RunSummary;
}

export interface ReferenceSong { id: string; audioSeconds: number; seconds: number; firstAudioSeconds: number | null; speed: number; stages?: BenchStages }

export interface BenchReference {
  id: string;
  fileName: string;
  importedAt: number;
  finishedAt: number | null;
  label: string;
  card: BenchCard | null;
  songs: ReferenceSong[];
  summary: { meanSeconds: number | null; speed: number | null; peakVramMib: number | null };
  suite: BenchSong[];
}

export class BenchmarkError extends Error {
  constructor(public readonly code: 'not_acemusic' | 'running' | 'not_found', message: string) {
    super(message);
  }
}

/** What the runner needs from the rest of the Studio; injected so that the tests can drive it. */
export interface BenchDeps {
  dir: string;
  generate: (params: Record<string, unknown>) => Promise<{ jobId: string }>;
  status: (jobId: string) => Promise<{ status: string; error?: string; result?: { audioUrls?: string[]; duration?: number; stages?: BenchStages } }>;
  cleanup: (jobId: string) => void;
  /** Asks the engine to give this job up; its status turns to failed once the engine has let it go. */
  interrupt: (jobId: string) => Promise<unknown>;
  removeAudio: (audioUrl: string) => Promise<unknown>;
  readVramMib: () => Promise<number | null>;
  /** True when the engine has no job queued or running (a failed or timed-out job may still be generating). */
  engineIdle: () => Promise<boolean>;
  /** Removes the audio copies a job left (one that failed or timed out may still write them after it was given up). */
  removeJobFiles: (jobId: string) => Promise<unknown>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  pollMs: number;
  songTimeoutMs: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Reads an ACE Music benchmark report (acemusic-profile-*.json); throws a BenchmarkError for anything else. */
export function parseAcemusicReport(json: unknown, fileName: string, importedAt = Date.now()): BenchReference {
  const bad = () => new BenchmarkError('not_acemusic', 'This file is not an ACE Music benchmark report with results (acemusic-profile-….json).');
  if (!json || typeof json !== 'object') throw bad();
  const r = json as Record<string, any>;
  const row = Array.isArray(r.rows) ? r.rows[0] : undefined;
  const suiteSamples = r.suite && Array.isArray(r.suite.samples) ? r.suite.samples : null;
  if (!row || !Array.isArray(row.samples) || !suiteSamples) throw bad();

  const songs: ReferenceSong[] = row.samples
    .filter((s: any) => s && s.status === 'ok' && num(s.audio_seconds) && num(s.generation_seconds))
    .map((s: any) => ({
      id: str(s.id),
      audioSeconds: s.audio_seconds,
      seconds: s.generation_seconds,
      firstAudioSeconds: num(s.first_pcm_seconds),
      speed: s.audio_seconds / s.generation_seconds,
      // Flash streams: its language model, DiT and decoder overlap, so these do not add up to its time.
      ...(num(s.ar_seconds) !== null || num(s.dit_seconds) !== null || num(s.decoder_seconds) !== null ? {
        stages: {
          ...(num(s.ar_seconds) !== null ? { lmSeconds: s.ar_seconds } : {}),
          ...(num(s.dit_seconds) !== null ? { ditSeconds: s.dit_seconds } : {}),
          ...(num(s.decoder_seconds) !== null ? { vaeSeconds: s.decoder_seconds } : {}),
        },
      } : {}),
    }));
  if (!songs.length) throw bad();

  const suite: BenchSong[] = suiteSamples
    .filter((s: any) => s && typeof s.id === 'string' && num(s.seed) !== null && typeof s.caption === 'string')
    .map((s: any) => ({
      id: s.id, language: typeof s.language === 'string' ? s.language : null, kind: str(s.kind) || 'vocal',
      seed: s.seed, caption: s.caption, lyrics: str(s.lyrics),
    }));
  if (!suite.length) throw bad();

  const gpu = r.device?.gpu;
  const card = gpu && typeof gpu.name === 'string' ? { name: gpu.name, totalMib: num(gpu.total_mib) ?? 0 } : null;
  const label = ['ACE Music', str(r.version), str(row.precision), str(row.mode)].filter(Boolean).join(' · ');
  return {
    id: str(r.id) || fileName,
    fileName,
    importedAt,
    finishedAt: num(r.finished_at),
    label,
    card,
    songs,
    summary: {
      meanSeconds: num(row.summary?.mean_seconds),
      speed: num(row.summary?.realtime),
      peakVramMib: num(row.memory?.peak_device_used_mib),
    },
    suite,
  };
}

/**
 * A song from its passes: the whole record of the median pass by time (the lower one of the two middle passes for an even
 * count), so that its length, time, speed and stages belong together; the highest card memory of all passes.
 */
function combine(base: Pick<SongResult, 'id' | 'language' | 'kind'>, passes: BenchPass[]): SongResult {
  const ok = passes.filter((p) => p.status === 'ok').sort((a, b) => (a.seconds ?? 0) - (b.seconds ?? 0));
  const peaks = passes.map((p) => p.peakVramMib).filter((v): v is number => typeof v === 'number');
  const peak = peaks.length ? { peakVramMib: Math.max(...peaks) } : {};
  if (!ok.length) return { ...base, status: 'failed', error: passes[passes.length - 1]?.error, passes, ...peak };
  const mid = ok[Math.floor((ok.length - 1) / 2)];
  return {
    ...base, status: 'ok', audioSeconds: mid.audioSeconds, seconds: mid.seconds, speed: mid.speed, ...peak,
    ...(mid.stages ? { stages: mid.stages } : {}), passes,
  };
}

function summarize(songs: SongResult[]): RunSummary {
  const ok = songs.filter((s) => s.status === 'ok');
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const peaks = songs.map((s) => s.peakVramMib).filter((v): v is number => typeof v === 'number');
  return {
    succeeded: ok.length,
    attempted: songs.length,
    meanSeconds: mean(ok.map((s) => s.seconds!)),
    meanSpeed: mean(ok.map((s) => s.speed!)),
    audioSeconds: ok.reduce((a, s) => a + (s.audioSeconds ?? 0), 0),
    peakVramMib: peaks.length ? Math.max(...peaks) : null,
  };
}

export class BenchmarkRunner {
  private run: BenchRun | null = null;
  private stopAsked = false;

  constructor(private readonly deps: BenchDeps) {}

  isRunning(): boolean {
    return this.run?.status === 'running';
  }

  current(): BenchRun | null {
    return this.run;
  }

  /** True from the moment a stop is asked until the engine has let the song go. */
  stopping(): boolean {
    return this.isRunning() && this.stopAsked;
  }

  /** Cuts the song under way, which is left out; the ones already measured are kept. */
  stop(): void {
    if (this.isRunning()) this.stopAsked = true;
  }

  reference(): BenchReference | null {
    try {
      return JSON.parse(readFileSync(path.join(this.deps.dir, 'reference.json'), 'utf8')) as BenchReference;
    } catch {
      return null;
    }
  }

  saveReference(ref: BenchReference): void {
    mkdirSync(this.deps.dir, { recursive: true });
    writeFileSync(path.join(this.deps.dir, 'reference.json'), JSON.stringify(ref, null, 2));
  }

  /** The songs a run plays: those of the imported report, or the embedded Flash suite. */
  suite(): BenchSong[] {
    const ref = this.reference();
    return ref?.suite?.length ? ref.suite : [...FLASH_SUITE_V3];
  }

  listRuns(): RunListing[] {
    let files: string[] = [];
    try { files = readdirSync(this.deps.dir).filter((f) => /^run-\d+\.json$/.test(f)); } catch { return []; }
    const runs: RunListing[] = [];
    for (const f of files) {
      try {
        const r = this.settled(JSON.parse(readFileSync(path.join(this.deps.dir, f), 'utf8')) as BenchRun);
        runs.push({ id: r.id, startedAt: r.startedAt, status: r.status, model: r.model, vae: r.vae, lm: r.lm ?? null, summary: r.summary });
      } catch { /* a damaged file is left out */ }
    }
    return runs.sort((a, b) => b.startedAt - a.startedAt);
  }

  getRun(id: string): BenchRun | null {
    if (this.run?.id === id) return this.run;
    if (!/^\d+$/.test(id)) return null;
    try {
      return this.settled(JSON.parse(readFileSync(path.join(this.deps.dir, `run-${id}.json`), 'utf8')) as BenchRun);
    } catch {
      return null;
    }
  }

  /** Deletes a past run for good. */
  deleteRun(id: string): void {
    const run = this.getRun(id);
    if (!run) throw new BenchmarkError('not_found', 'Run not found');
    if (run.status === 'running') throw new BenchmarkError('running', 'This run is under way: stop it first.');
    rmSync(path.join(this.deps.dir, `run-${id}.json`), { force: true });
    if (this.run?.id === id) this.run = null;
  }

  /** A run still "running" on the disk but not under way here was cut off (the server stopped): it is a stopped run. */
  private settled(run: BenchRun): BenchRun {
    return run.status === 'running' && !(this.isRunning() && this.run?.id === run.id) ? { ...run, status: 'stopped' } : run;
  }

  start(opts: { songs: BenchSong[]; settings: BenchSettings; model: string; vae: string; lm: BenchLm | null; card: BenchCard | null; repeats?: number }): { run: BenchRun; done: Promise<BenchRun> } {
    if (this.isRunning()) throw new BenchmarkError('running', 'A benchmark is already running.');
    const startedAt = this.deps.now();
    const run: BenchRun = {
      id: String(startedAt), startedAt, status: 'running', model: opts.model, vae: opts.vae, lm: opts.lm, card: opts.card,
      settings: opts.settings, total: opts.songs.length, repeats: Math.max(1, Math.round(opts.repeats ?? 1)), songs: [],
    };
    this.run = run;
    this.stopAsked = false;
    const done = this.play(run, opts.songs);
    return { run, done };
  }

  private save(run: BenchRun): void {
    try {
      mkdirSync(this.deps.dir, { recursive: true });
      writeFileSync(path.join(this.deps.dir, `run-${run.id}.json`), JSON.stringify(run, null, 2));
    } catch (err) {
      console.warn(`[Benchmark] could not save the run: ${(err as Error).message}`);
    }
  }

  private async play(run: BenchRun, songs: BenchSong[]): Promise<BenchRun> {
    let cut = false;
    for (const song of songs) {
      if (this.stopAsked) break;
      const passes: BenchPass[] = [];
      // A song stopped between two passes keeps those it has finished.
      while (passes.length < run.repeats && !this.stopAsked) {
        const pass = await this.playOne(run, song);
        if (pass) passes.push(pass);
      }
      cut = passes.length < run.repeats;
      if (!passes.length) break;
      run.songs.push(combine({ id: song.id, language: song.language, kind: song.kind }, passes));
      run.summary = summarize(run.songs);
      this.save(run);
    }
    // The last song ended before the engine heard the stop: every song was played, the run is complete.
    run.status = run.songs.length === run.total && !cut ? 'complete' : 'stopped';
    run.finishedAt = this.deps.now();
    run.summary = summarize(run.songs);
    this.stopAsked = false;
    if (run.songs.length) this.save(run);
    else this.run = null; // stopped before the end of the first song: nothing was measured, nothing to list
    return run;
  }

  /** One pass of a song; null when a stop cut it. A song that ends before the engine hears the stop still counts. */
  private async playOne(run: BenchRun, song: BenchSong): Promise<BenchPass | null> {
    const params = {
      customMode: true,
      style: song.caption,
      lyrics: song.lyrics,
      title: `benchmark ${song.id}`,
      instrumental: song.kind === 'instrumental',
      vocalLanguage: song.language || 'unknown',
      seed: song.seed,
      randomSeed: false,
      batchSize: 1,
      audioFormat: 'flac',
      ...run.settings,
    };
    let peak: number | null = null;
    const sample = async () => {
      const v = await this.deps.readVramMib().catch(() => null);
      if (typeof v === 'number' && (peak === null || v > peak)) peak = v;
    };
    let jobId: string;
    // The song is timed from when it leaves the queue: a job still waiting behind another one is not generating.
    let t0 = this.deps.now();
    try {
      ({ jobId } = await this.deps.generate(params));
    } catch (err) {
      return { status: 'failed', error: (err as Error).message };
    }
    try {
      for (;;) {
        await this.deps.sleep(this.deps.pollMs);
        await sample();
        // Asked again at each poll: the engine forgets a stop that comes just before it starts the song.
        const cutting = this.stopAsked;
        if (cutting) await this.deps.interrupt(jobId).catch(() => {});
        const st = await this.deps.status(jobId);
        if (st.status === 'queued') t0 = this.deps.now();
        if (st.status === 'succeeded') {
          const seconds = (this.deps.now() - t0) / 1000;
          const audioSeconds = st.result?.duration ?? 0;
          for (const url of st.result?.audioUrls ?? []) await this.deps.removeAudio(url).catch(() => {});
          return {
            status: 'ok', audioSeconds, seconds, speed: seconds > 0 ? audioSeconds / seconds : 0,
            ...(peak !== null ? { peakVramMib: peak } : {}),
            ...(st.result?.stages ? { stages: st.result.stages } : {}),
          };
        }
        if (st.status === 'failed' || st.status === 'cancelled') {
          await this.settle(jobId);
          if (cutting) return null;
          return { status: 'failed', error: st.error || st.status, ...(peak !== null ? { peakVramMib: peak } : {}) };
        }
        if (this.deps.now() - t0 > this.deps.songTimeoutMs) {
          await this.settle(jobId);
          return { status: 'failed', error: 'timeout', ...(peak !== null ? { peakVramMib: peak } : {}) };
        }
      }
    } finally {
      this.deps.cleanup(jobId);
    }
  }

  /**
   * A job given up on may still be generating in the engine (it stops at its next step at best): the next song would wait behind it
   * and its time would count. Waits until the engine is free (at most one song's timeout), then removes what the job wrote.
   */
  private async settle(jobId: string): Promise<void> {
    const start = this.deps.now();
    while (!(await this.deps.engineIdle().catch(() => true))) {
      if (this.deps.now() - start > this.deps.songTimeoutMs) break;
      await this.deps.sleep(this.deps.pollMs);
    }
    await this.deps.removeJobFiles(jobId).catch(() => {});
  }
}
