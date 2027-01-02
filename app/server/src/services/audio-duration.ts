// services/audio-duration.ts
//
// The length of an audio file. ffprobe answers first; if it cannot be run (on Windows, Smart App Control can refuse
// ffprobe.exe for a while after the install, while ffmpeg.exe already starts) the Python of the engine answers instead, through soundfile,
// which is the library that wrote the file in the first place. Never throws: 0 means "unknown".

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from '../config/index.js';

export interface DurationProbes {
  /** The raw text ffprobe printed. Throws when ffprobe cannot be run. */
  ffprobe(filePath: string): Promise<string>;
  /** The raw text the Python fallback printed. Throws when it cannot be run. */
  python(filePath: string): Promise<string>;
}

const PYTHON_SNIPPET = 'import sys, soundfile as sf; print(sf.info(sys.argv[1]).duration)';

// Asked in a process apart, and awaited: the server used to answer nothing (pages, status of a song) during each reading, one per file
// of a dataset.
const run = (command: string, args: string[], options: { timeout: number; windowsHide: boolean }) => promisify(execFile)(command, args, options);
const systemProbes: DurationProbes = {
  ffprobe: async (filePath) =>
    (await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath], {
      timeout: 30_000,
      windowsHide: true,
    })).stdout,
  python: async (filePath) =>
    (await run(config.pipeline.pythonPath, ['-c', PYTHON_SNIPPET, filePath], { timeout: 60_000, windowsHide: true })).stdout,
};

/** Seconds as printed by a probe, or null when the text is not a usable length. */
function parseSeconds(text: string): number | null {
  const seconds = parseFloat(text.trim());
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

let warnedFfprobe = false;

/** In whole seconds, as the library keeps it. */
export const getAudioDuration = async (filePath: string, probes: DurationProbes = systemProbes): Promise<number> => Math.round(await exactSeconds(filePath, probes));

/** As it is, to compare a moment of the sound with its end. */
export async function exactSeconds(filePath: string, probes: DurationProbes = systemProbes): Promise<number> {
  try {
    const seconds = parseSeconds(await probes.ffprobe(filePath));
    if (seconds !== null) return seconds;
  } catch (error) {
    if (!warnedFfprobe) {
      warnedFfprobe = true;
      const why = error instanceof Error ? error.message.split('\n')[0] : String(error);
      console.warn(`[audio] ffprobe could not be run (${why}); using the engine's Python to read the length of audio files instead.`);
    }
  }
  try {
    const seconds = parseSeconds(await probes.python(filePath));
    if (seconds !== null) return seconds;
  } catch {
    // Nothing could read the file: the length stays unknown.
  }
  return 0;
}

const listSounds = async (filePath: string) => (await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', filePath],
  { timeout: 30_000, windowsHide: true })).stdout;

/** Whether a file holds a sound; null when ffprobe cannot be run, or takes too long: nothing is said against the file then. */
export async function holdsAudio(filePath: string, probe: (filePath: string) => Promise<string> = listSounds): Promise<boolean | null> {
  try {
    return (await probe(filePath)).includes('audio');
  } catch (error) {
    return typeof (error as { code?: unknown }).code === 'number' ? false : null; // a number: ffprobe ran, and could not read the file
  }
}
