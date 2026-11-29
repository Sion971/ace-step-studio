// services/mashup.ts
//
// "Mashup" mode of the Create tab: an instrumental made of two songs. Each song is split into its parts by Demucs
// (drums, bass, other instruments, vocals); the parts chosen from A and from B are mixed, B brought to A's tempo (and,
// if asked, to its key), started when asked and at the volume asked. The mix lasts as long as A, which sets the tempo
// and the length. The result is a FLAC that the route files as a new import (routes/referenceTrack.ts), then the panel
// loads it as its source; new lyrics can then be sung on it ("Add a track", vocals).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config/index.js';
import { atempoChain, runFfmpegChecked } from './audio-transcode.js';
import { runSeparation } from './demucs-runner.js';

export const MASHUP_STEMS = ['drums', 'bass', 'other', 'vocals'] as const;
export type MashupStem = (typeof MASHUP_STEMS)[number];
/** Demucs (htdemucs) writes its parts at 44.1 kHz; the mix stays there. */
export const MASHUP_RATE = 44100;

export interface MashupB {
  stems: MashupStem[];
  /** A's tempo / B's tempo: B is played that much faster (1 = unchanged). 0.5 to 2. */
  tempoRatio: number;
  /** Semitones B is moved by to reach A's key (0 = unchanged). -12 to 12. */
  semitones: number;
  /** When B starts in the mix, in seconds: later (> 0) or with its beginning skipped (< 0). */
  offset: number;
  /** B's volume, 0 to 2 (1 = as separated). */
  volume: number;
}

export interface MashupRequest {
  aStems: MashupStem[];
  b: MashupB;
}

/** The request's errors, in plain words (empty when it can be made). */
export function mashupProblems(req: MashupRequest): string[] {
  const problems: string[] = [];
  const valid = (list: unknown) => Array.isArray(list) && list.length > 0 && list.every((s) => (MASHUP_STEMS as readonly string[]).includes(s));
  if (!valid(req.aStems)) problems.push('Choose at least one part of song A (drums, bass, other, vocals)');
  if (!valid(req.b?.stems)) problems.push('Choose at least one part of song B (drums, bass, other, vocals)');
  const b = req.b ?? ({} as MashupB);
  if (!(b.tempoRatio >= 0.5 && b.tempoRatio <= 2)) problems.push("B's tempo ratio must be between 0.5 and 2");
  if (!(Number.isInteger(b.semitones) && b.semitones >= -12 && b.semitones <= 12)) problems.push('The key change must be a whole number of semitones between -12 and 12');
  if (!(b.offset >= -600 && b.offset <= 600)) problems.push("B's start must be within 10 minutes");
  if (!(b.volume >= 0 && b.volume <= 2)) problems.push("B's volume must be between 0 and 2");
  return problems;
}

/**
 * B's tempo and key changes as ffmpeg filters. The key moves by resampling (asetrate: pitch and speed change together),
 * then atempo brings the speed to the one asked without touching the pitch again.
 */
export function bTimingFilters(tempoRatio: number, semitones: number): string[] {
  const pitch = 2 ** (semitones / 12);
  const filters: string[] = [];
  if (semitones !== 0) filters.push(`asetrate=${Math.round(MASHUP_RATE * pitch)}`, `aresample=${MASHUP_RATE}`);
  const tempo = tempoRatio / pitch;
  if (Math.abs(tempo - 1) > 1e-4) filters.push(atempoChain(tempo));
  return filters;
}

/** The ffmpeg arguments that mix A's parts and B's parts into `output` (FLAC, A's length). */
export function buildMashupArgs(aFiles: string[], bFiles: string[], b: MashupB, output: string): string[] {
  const inputs = [...aFiles, ...bFiles].flatMap((f) => ['-i', f]);
  const norm = `aresample=${MASHUP_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const graph: string[] = [];
  const side = (files: string[], first: number, label: string) => {
    files.forEach((_, i) => graph.push(`[${first + i}:a]${norm}[${label}${i}]`));
    const ins = files.map((_, i) => `[${label}${i}]`).join('');
    graph.push(files.length > 1 ? `${ins}amix=inputs=${files.length}:normalize=0:duration=longest[${label}]` : `${ins}anull[${label}]`);
  };
  side(aFiles, 0, 'a');
  side(bFiles, aFiles.length, 'b');
  const bChain = [...bTimingFilters(b.tempoRatio, b.semitones)];
  if (b.offset > 0) bChain.push(`adelay=${Math.round(b.offset * 1000)}:all=1`);
  if (b.offset < 0) bChain.push(`atrim=start=${(-b.offset).toFixed(3)}`, 'asetpts=PTS-STARTPTS');
  bChain.push(`volume=${b.volume.toFixed(3)}`);
  graph.push(`[b]${bChain.join(',')}[bt]`);
  // A sets the length (duration=first); a limiter keeps two full mixes from clipping.
  graph.push('[a][bt]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95[out]');
  return ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', graph.join(';'), '-map', '[out]', '-vn',
    '-ar', String(MASHUP_RATE), '-c:a', 'flac', '-compression_level', '8', output];
}

export interface MashupDeps {
  /** The four parts of a song (paths of WAV files by name). */
  separate: (file: string) => Promise<Record<MashupStem, string>>;
  ffmpeg: (args: string[]) => Promise<void>;
}

/**
 * The parts of a song, separated once and kept a while: trying another start or volume for B does not split the songs
 * again (a separation takes a few minutes: Demucs runs on the processor). Kept in Demucs' staging folder, emptied after 30 minutes unused.
 */
export async function separateCached(file: string): Promise<Record<MashupStem, string>> {
  const info = statSync(file);
  const key = createHash('sha1').update(`${path.resolve(file)}|${info.size}|${info.mtimeMs}`).digest('hex').slice(0, 20);
  const dir = path.join(config.demucsStaging.dir, `mashup-${key}`);
  const stems = Object.fromEntries(MASHUP_STEMS.map((s) => [s, path.join(dir, `${s}.wav`)])) as Record<MashupStem, string>;
  if (MASHUP_STEMS.every((s) => existsSync(stems[s]))) {
    const now = new Date();
    utimesSync(dir, now, now); // used again: the staging purge counts from now
    console.log(`[mashup] parts of ${path.basename(file)} already separated, reused`);
    return stems;
  }
  const work = mkdtempSync(path.join(os.tmpdir(), 'mashup-sep-'));
  try {
    console.log(`[mashup] separating ${path.basename(file)} (Demucs, 4 parts)...`);
    const result = await runSeparation(file, work, '4');
    if (!result.success || !result.stems) throw new Error(result.error || 'Demucs gave no parts');
    mkdirSync(dir, { recursive: true });
    for (const s of MASHUP_STEMS) {
      const made = result.stems[s];
      if (!made || !existsSync(made)) throw new Error(`Demucs gave no "${s}" part`);
      renameSync(made, stems[s]);
    }
    console.log(`[mashup] ${path.basename(file)} separated in ${result.elapsedSeconds ?? '?'} s`);
    return stems;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The mashup of the two files, as FLAC data. */
export async function makeMashup(aFile: string, bFile: string, req: MashupRequest, deps: MashupDeps = { separate: separateCached, ffmpeg: runFfmpegChecked }): Promise<Buffer> {
  const problems = mashupProblems(req);
  if (problems.length) throw new Error(problems.join('; '));
  const aParts = await deps.separate(aFile);
  const bParts = await deps.separate(bFile);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'studio-mashup-'));
  try {
    const output = path.join(dir, 'mashup.flac');
    await deps.ffmpeg(buildMashupArgs(req.aStems.map((s) => aParts[s]), req.b.stems.map((s) => bParts[s]), req.b, output));
    return await readFile(output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
