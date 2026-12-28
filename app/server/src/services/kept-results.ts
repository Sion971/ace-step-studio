// services/kept-results.ts
//
// What was worked out from an audio (its stems, its MIDI), kept to be given again: the same song asked by the stems window, the
// score and the melody was separated each time, seconds on a good card and minutes on a small machine. A result is found by the
// audio itself (its bytes) and by what was asked, so it does not matter which window asks, nor whether the Studio restarted.
//
// One folder per result: its files and result.json. Beyond `maxBytes`, those unused the longest go. Never one used in the last half
// hour: a page may still be reading its files one after the other.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const IN_USE_MS = 30 * 60_000;
const INFO = 'result.json';

/** The name of a result: the audio, and everything that changes what comes out of it. */
export function keyOf(audio: Buffer, ...asked: string[]): string {
  return createHash('sha256').update(JSON.stringify(asked)).update('\n').update(audio).digest('hex').slice(0, 40);
}

function move(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch (error) {
    // The temporary folder is on another disk: a file cannot be renamed from one to the other.
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    copyFileSync(from, to);
    rmSync(from, { force: true });
  }
}

export interface Kept { info: Record<string, unknown>; names: string[] }

export class KeptResults {
  constructor(private readonly dir: string, private readonly maxBytes: () => number) {
    mkdirSync(dir, { recursive: true });
  }

  /** The result, or null when there is none. It then counts as just used. */
  get(key: string): Kept | null {
    try {
      const folder = path.join(this.dir, key);
      const info = JSON.parse(readFileSync(path.join(folder, INFO), 'utf8')) as Record<string, unknown>;
      this.touch(folder);
      return { info, names: readdirSync(folder).filter((name) => name !== INFO).sort() };
    } catch {
      return null;
    }
  }

  /** The path of a file of a result, or null (unknown, or a name that would leave the folder). */
  file(key: string, name: string): string | null {
    if (!/^[a-f0-9-]+$/i.test(key) || !/^[\w-]+\.\w+$/.test(name)) return null;
    const folder = path.join(this.dir, key);
    const file = path.join(folder, name);
    if (!existsSync(file)) return null;
    this.touch(folder);
    return file;
  }

  /** Moves the files in. result.json comes last: a folder without it was cut before its end, and is not a result. */
  keep(key: string, files: Record<string, string>, info: Record<string, unknown>): void {
    const folder = path.join(this.dir, key);
    mkdirSync(folder, { recursive: true });
    for (const [name, from] of Object.entries(files)) move(from, path.join(folder, name));
    writeFileSync(path.join(folder, INFO), JSON.stringify(info));
    this.touch(folder);
    this.tidy();
  }

  /** Lets go of what is cut, then of the results unused the longest until the rest fits. */
  tidy(): void {
    const now = Date.now();
    const results: Array<{ folder: string; usedAt: number; bytes: number }> = [];
    let total = 0;
    for (const name of readdirSync(this.dir)) {
      const folder = path.join(this.dir, name);
      try {
        const usedAt = statSync(folder).mtimeMs;
        const isWhole = existsSync(path.join(folder, INFO));
        if (!isWhole && now - usedAt > IN_USE_MS) {
          rmSync(folder, { recursive: true, force: true });
          continue;
        }
        const bytes = readdirSync(folder).reduce((sum, file) => sum + statSync(path.join(folder, file)).size, 0);
        total += bytes;
        results.push({ folder, usedAt, bytes });
      } catch { /* gone meanwhile */ }
    }
    for (const { folder, usedAt, bytes } of results.sort((a, b) => a.usedAt - b.usedAt)) {
      if (total <= this.maxBytes()) return;
      if (now - usedAt <= IN_USE_MS) continue;
      rmSync(folder, { recursive: true, force: true });
      total -= bytes;
    }
  }

  private touch(folder: string): void {
    const now = new Date();
    try { utimesSync(folder, now, now); } catch { /* gone meanwhile */ }
  }
}
