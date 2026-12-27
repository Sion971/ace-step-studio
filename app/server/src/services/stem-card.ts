// Stem separation (Demucs) on the card, and what the generation queue needs to know about it.
//
// demucs_separate.py runs first with the engine's Python, which has PyTorch with CUDA (Demucs is installed there by
// install.sh / install.bat), then with the audio tools Python (processor) if the engine's cannot import Demucs (an
// update by `git pull` alone, a file refused by Smart App Control) or ends without an answer (a crash). The script
// picks the card or the processor. A process that touched the card without using it (too little free memory, a card
// error, out of memory partway) keeps a session on the card until it exits: it answers "retry-cpu" instead, and the
// separation is redone in a fresh process with DEMUCS_DEVICE=cpu. "[demucs] Appareil : cpu" is printed only by a
// process that never touched the card.
//
// A separation on the card takes about 0.8 GB for a few seconds. A generation started meanwhile can run out of card
// memory (normal mode loads the whole model), so the queue waits for it, as it waits for an AI cover.

import type { ChildProcess, SpawnOptions } from 'child_process';

export interface SeparateResult {
  success: boolean;
  code?: string;
  model?: string;
  device?: string;
  stems?: Record<string, string>;
  elapsedSeconds?: number;
  /** Voice and instrumental: the passages without words, given back to the instrumental. */
  wordless?: [number, number][];
  error?: string;
}

/** Counts the separations that may be using the card. */
export class CardUse {
  private inUse = 0;
  private idleWaiters: Array<(idle: boolean) => void> = [];

  begin(): void {
    this.inUse += 1;
  }

  end(): void {
    if (this.inUse === 0) return;
    this.inUse -= 1;
    if (this.inUse === 0) {
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      for (const wake of waiters) wake(true);
    }
  }

  busy(): boolean {
    return this.inUse > 0;
  }

  /** Resolves true as soon as no separation holds the card, or false after `maxMs` if one still does. */
  whenIdle(maxMs: number): Promise<boolean> {
    if (this.inUse === 0) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        const at = this.idleWaiters.indexOf(wake);
        if (at >= 0) this.idleWaiters.splice(at, 1);
        resolve(false);
      }, maxMs);
      timer.unref?.();
      const wake = (idle: boolean) => {
        clearTimeout(timer);
        resolve(idle);
      };
      this.idleWaiters.push(wake);
    });
  }
}

export const stemCard = new CardUse();

/** How long a queued generation waits for a separation on the card (about 10 s in practice) before it starts anyway. */
export const STEMS_WAIT_MAX_MS = 2 * 60_000;

export async function waitForStemsBeforeGeneration(card: Pick<CardUse, 'busy' | 'whenIdle'>, maxMs = STEMS_WAIT_MAX_MS): Promise<boolean> {
  if (!card.busy()) return true;
  console.log('[queue] a stem separation is using the card: the next generation waits for it');
  const idle = await card.whenIdle(maxMs);
  if (!idle) console.warn(`[queue] the stem separation still holds the card after ${Math.round(maxMs / 1000)} s: the generation starts anyway`);
  return idle;
}

/** The device named by the last "[demucs] Appareil : ..." line of a chunk of the script's output, if any. */
export function deviceLine(text: string): 'cuda' | 'cpu' | null {
  const all = [...text.matchAll(/\[demucs\] Appareil : (cuda|cpu)\b/g)];
  return all.length ? (all[all.length - 1][1] as 'cuda' | 'cpu') : null;
}

/** The Pythons to try, in order: the engine's (CUDA), then the audio tools one. Missing ones and duplicates are left out. */
export function demucsPythons(engine: string, tools: string, exists: (p: string) => boolean): string[] {
  const out: string[] = [];
  for (const p of [engine, tools]) {
    if (p && exists(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

/** The device asked for first: the processor while a generation is queued or running, else DEMUCS_DEVICE or auto. */
export function firstDevice(generationActive: boolean, env: string | undefined): string {
  if (generationActive) return 'cpu';
  return env && env.trim() ? env.trim() : 'auto';
}

/** Runs the separation with each Python in turn. "retry-cpu": the same Python again, on the processor. "no-demucs" or
 *  "no-output" (Demucs not importable, or a crash): the next Python. Anything else is the answer. */
export async function separateWithFallback(
  pythons: string[],
  run: (python: string, device: string) => Promise<SeparateResult>,
  device: string,
): Promise<SeparateResult> {
  if (pythons.length === 0) {
    throw new Error('No Python environment with Demucs found: run install.sh (or install.bat) again.');
  }
  let result: SeparateResult = { success: false };
  for (const python of pythons) {
    result = await run(python, device);
    if (result.code === 'retry-cpu') {
      console.log(`[demucs] the card could not be used (${result.error ?? '?'}): separating again on the processor`);
      result = await run(python, 'cpu');
    }
    if (result.code !== 'no-demucs' && result.code !== 'no-output') return result;
    console.log(`[demucs] Demucs not usable with ${python} (${result.error ?? 'import failed'}): trying the next environment`);
  }
  return result;
}

export interface RunScriptOptions {
  python: string;
  args: string[];
  /** DEMUCS_DEVICE given to the script: "cpu", "auto" or "cuda". */
  device: string;
  /** Count the card as taken (engine Python, device not "cpu") until the script says "cpu" or ends. */
  holdCard: boolean;
  card: CardUse;
  timeoutMs: number;
  spawnFn: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
  log: (text: string) => void;
}

/** Runs demucs_separate.py once. Resolves with its JSON line, or with code "no-output" when it ends without one;
 *  rejects on a process error or a timeout. The card is let go on every path. */
export function runDemucsScript(o: RunScriptOptions): Promise<SeparateResult> {
  return new Promise((resolve, reject) => {
    let holdsCard = false;
    const release = () => {
      if (holdsCard) { holdsCard = false; o.card.end(); }
    };

    let proc: ChildProcess;
    try {
      proc = o.spawnFn(o.python, o.args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, DEMUCS_DEVICE: o.device },
      });
    } catch (err) {
      reject(err);
      return;
    }
    if (o.holdCard) { holdsCard = true; o.card.begin(); }

    let stdout = '';
    // Seule la fin est gardee : assez pour une ligne "Appareil" coupee en deux morceaux, sans relire toute la sortie.
    let stderr = '';
    proc.stdout?.on('data', (chunk) => { stdout += chunk.toString(); });
    proc.stderr?.on('data', (chunk) => {
      const text = chunk.toString();
      stderr = (stderr + text).slice(-512);
      if (holdsCard && deviceLine(stderr) === 'cpu') release();
      o.log(text.trim());
    });

    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
      release();
      reject(new Error(`Separation interrupted after ${o.timeoutMs / 1000}s (timeout).`));
    }, o.timeoutMs);

    proc.on('close', () => {
      clearTimeout(timeout);
      release();
      const line = stdout.trim().split('\n').pop() || '';
      try {
        resolve(JSON.parse(line) as SeparateResult);
      } catch {
        resolve({ success: false, code: 'no-output', error: `Unexpected output from the separation script: ${(stdout || stderr).slice(-500)}` });
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timeout);
      release();
      reject(err);
    });
  });
}
