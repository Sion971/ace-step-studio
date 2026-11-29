// services/run-tool.ts
//
// One way to run ffmpeg and the audio helper scripts: stdin closed (and "-nostdin" for ffmpeg, which otherwise reads
// the console for its "q to quit" keys and can sit waiting), a time limit after which the process is killed, and the
// end of stderr kept for the error message. Before this, a stuck ffmpeg (a damaged file, a codec waiting forever)
// left an export, a mix or a normalization waiting with no end (upstream ACE-Step #1396 / #1343 did the same in the
// engine).
import { spawn } from 'node:child_process';
import path from 'node:path';

export interface RunToolOptions {
  /** Kill the process after this long (none when 0 or absent: a video render can rightly take long). */
  timeoutMs?: number;
  cwd?: string;
  /** Kill the process when aborted (a cancelled video render). */
  signal?: AbortSignal;
  /** How much of the end of stderr to keep (default 20 000 characters). */
  keepStderr?: number;
}

export interface RunToolResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
}

/** Ten minutes: far more than an export, a mix or a loudness pass of the longest song takes. */
export const AUDIO_TOOL_TIMEOUT_MS = 10 * 60_000;

// win32.basename splits on / and \ alike.
const isFfmpeg = (bin: string) => /^ffmpeg(\.exe)?$/i.test(path.win32.basename(bin));

/** ffmpeg arguments with "-nostdin" first (once). */
export const withNoStdin = (bin: string, args: string[]): string[] =>
  isFfmpeg(bin) && !args.includes('-nostdin') ? ['-nostdin', ...args] : args;

/** Runs the tool; resolves with how it ended (rejects only when it cannot be started at all). */
export function runTool(bin: string, args: string[], options: RunToolOptions = {}): Promise<RunToolResult> {
  const keep = options.keepStderr ?? 20_000;
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      resolve({ code: null, stdout: '', stderr: '', timedOut: false, aborted: true });
      return;
    }
    const proc = spawn(bin, withNoStdin(bin, args), { windowsHide: true, cwd: options.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    const kill = () => { try { proc.kill('SIGKILL'); } catch { /* already gone */ } };
    const timer = options.timeoutMs ? setTimeout(() => { timedOut = true; kill(); }, options.timeoutMs) : null;
    const onAbort = () => { aborted = true; kill(); };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    proc.stdout?.on('data', (d) => { stdout += d.toString(); });
    proc.stderr?.on('data', (d) => { stderr += d.toString(); if (stderr.length > keep * 2) stderr = stderr.slice(-keep); });
    const done = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };
    proc.on('error', (e) => { done(); reject(new Error(`${path.basename(bin)} could not be started: ${e.message}`)); });
    proc.on('close', (code) => {
      done();
      resolve({ code, stdout, stderr: stderr.length > keep ? stderr.slice(-keep) : stderr, timedOut, aborted });
    });
  });
}

/** A short reason for a run that did not end well. */
export function toolFailure(bin: string, r: RunToolResult, timeoutMs?: number, tail = 600): string {
  const name = path.basename(bin);
  if (r.timedOut) return `${name} stopped after ${Math.round((timeoutMs ?? 0) / 1000)} s without finishing`;
  if (r.aborted) return 'cancelled';
  return `${name} failed (code ${r.code}): ${r.stderr.slice(-tail)}`;
}
