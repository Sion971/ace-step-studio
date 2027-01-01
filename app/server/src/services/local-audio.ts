// services/local-audio.ts
//
// The file on this machine behind an audio URL of the Studio ("/audio/…", or the same path on the Studio's own address), or null for
// anything else: another site, or a path that would leave the audio folder ("/audio/../…"). These files are served to anyone who has the
// URL, so reading one here gives nothing more than the URL already does.

import path from 'node:path';
import { rmdir, stat, unlink } from 'node:fs/promises';

export function localAudioFile(audioUrl: unknown, audioDir: string): string | null {
  if (typeof audioUrl !== 'string' || !audioUrl) return null;
  let pathname = audioUrl.split('?')[0];
  if (/^https?:\/\//i.test(audioUrl)) {
    try { pathname = new URL(audioUrl).pathname; } catch { return null; }
  }
  if (!pathname.startsWith('/audio/')) return null;
  let rel: string;
  try { rel = decodeURIComponent(pathname.slice('/audio/'.length)); } catch { return null; }
  const root = path.resolve(audioDir);
  const file = path.resolve(root, rel);
  return file.startsWith(root + path.sep) ? file : null;
}

/** True when `file`, once resolved (".." removed), is inside one of `roots` (not the root itself). */
export function isInsideAny(file: string, roots: string[]): boolean {
  const resolved = path.resolve(file);
  return roots.some((root) => {
    const r = path.resolve(root);
    return resolved.startsWith(r + path.sep);
  });
}

/**
 * The file behind an audio reference the engine is given (resolveAudioPath in acestep.ts):
 * - a Studio audio URL ("/audio/…", or the same path on the Studio's address): its file in the audio folder;
 * - an absolute path: kept only inside `roots` (the Studio folder, Gradio's temporary folder), where the engine's outputs and
 *   uploads live;
 * - another web address: returned as it is, for the caller to fetch;
 * - anything else ("/audio/../…", a path elsewhere on the disk): '' (no file).
 */
export function studioAudioPath(audioUrl: string, audioDir: string, roots: string[]): string {
  if (!audioUrl) return '';
  if (/^https?:\/\//i.test(audioUrl)) {
    let pathname = '';
    try { pathname = new URL(audioUrl).pathname; } catch { return ''; }
    if (!pathname.startsWith('/audio/')) return audioUrl;
    return localAudioFile(audioUrl, audioDir) ?? '';
  }
  if (audioUrl.startsWith('/audio/')) return localAudioFile(audioUrl, audioDir) ?? '';
  if (path.isAbsolute(audioUrl) && isInsideAny(audioUrl, roots)) return path.resolve(audioUrl);
  return '';
}

/**
 * A file the engine's output is first copied to (services/acestep.ts), at the root: `job_<time>_<random>_<n>.<ext>`, or
 * `job_<time>_<random>_mix_<n>.<ext>` for the mixes of a Lego / Complete generation.
 */
const ENGINE_COPY = /^job_\d+_[a-z0-9]+_(?:mix_)?\d+\.(flac|mp3|wav|ogg|opus|m4a|aac)$/i;

/**
 * Deletes the engine's temporary copy behind `audioUrl` once its song is stored under the user's folder (routes/generate.ts).
 * Every generation left one at the root of the audio folder, never read again: a second copy of each song and of each
 * rejected variation (41.8 GB on one install). Only such a file, directly in `audioDir`, is ever removed. True if it was.
 */
export async function removeEngineCopy(audioUrl: string, audioDir: string): Promise<boolean> {
  const file = localAudioFile(audioUrl, audioDir);
  if (!file || path.dirname(file) !== path.resolve(audioDir) || !ENGINE_COPY.test(path.basename(file))) return false;
  try {
    await unlink(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Deletes what the engine wrote for a song (its audio and the .json of its settings, in `outputsDir`/batch_<time>/) once the
 * Studio has its own copy, then the batch folder when it is empty. Nothing in the Studio reads them again, and nothing ever
 * emptied the folder (41 GB on one install). Only a file directly in such a folder, whose copy has the same size, is removed.
 * True if it was.
 */
export async function removeEngineOutput(enginePath: string, copy: string, outputsDir: string): Promise<boolean> {
  const file = path.resolve(enginePath);
  const batch = path.dirname(file);
  const name = path.basename(file).match(/^(.+?)(?:_fallback_[0-9a-f]{8})?\.(?:flac|mp3|wav|ogg|opus|m4a|aac)$/i);
  if (!name || !/^batch_\d+$/.test(path.basename(batch)) || !samePath(path.dirname(batch), outputsDir)) return false;
  try {
    if ((await stat(file)).size !== (await stat(copy)).size) return false;
    await unlink(file);
  } catch {
    return false;
  }
  await unlink(path.join(batch, `${name[1]}.json`)).catch(() => {});
  await rmdir(batch).catch(() => {}); // refused while other songs of the batch are still there
  return true;
}

/** Windows gives the same folder with another case ("c:\\" and "C:\\"). */
function samePath(a: string, b: string): boolean {
  const [x, y] = [path.resolve(a), path.resolve(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}
