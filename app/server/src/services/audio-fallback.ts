// services/audio-fallback.ts
//
// Audio work without ffmpeg. On Windows, Smart App Control may refuse ffmpeg's DLLs for a long time (TROUBLESHOOTING.md, section 46); the
// services that use ffmpeg (track mix, tempo stretch, loudness normalisation and mastering) then call `audio-tools/audio_fallback.py`, run with
// the engine's Python (numpy, scipy and soundfile are part of the engine's requirements).

import { AUDIO_TOOL_TIMEOUT_MS, runTool } from './run-tool.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
/** app/server/audio-tools/audio_fallback.py, from src/services and from dist/services alike. */
export const FALLBACK_SCRIPT = path.resolve(here, '../../audio-tools/audio_fallback.py');

/** Runs one command of the script; resolves with what it printed, rejects with its last error lines. */
export async function runFallbackTool(args: string[], python: string = config.pipeline.pythonPath): Promise<string> {
  const r = await runTool(python, [FALLBACK_SCRIPT, ...args], { timeoutMs: AUDIO_TOOL_TIMEOUT_MS });
  if (r.timedOut) throw new Error(`audio_fallback stopped after ${AUDIO_TOOL_TIMEOUT_MS / 1000} s without finishing`);
  if (r.code !== 0) throw new Error(`audio_fallback failed (code ${r.code}): ${r.stderr.slice(-600)}`);
  return r.stdout;
}

export const oneLine = (e: unknown): string => String(e instanceof Error ? e.message : e).split('\n')[0];
