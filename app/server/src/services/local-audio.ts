// services/local-audio.ts
//
// The file on this machine behind an audio URL of the Studio ("/audio/…", or the same path on the Studio's own address), or null for
// anything else: another site, or a path that would leave the audio folder ("/audio/../…"). These files are served to anyone who has the
// URL, so reading one here gives nothing more than the URL already does.

import path from 'node:path';

export function localAudioFile(audioUrl: unknown, audioDir: string): string | null {
  if (typeof audioUrl !== 'string' || !audioUrl) return null;
  let pathname = audioUrl;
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
