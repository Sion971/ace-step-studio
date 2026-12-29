// services/training-files.ts
//
// What the user gives and writes for a training, kept: the songs sent, under their own names, and what was written about them when the
// dataset is built again.
import { createReadStream, existsSync } from 'fs';
import { copyFile, readFile, rename, rm, stat } from 'fs/promises';
import path from 'path';

/** multer reads the name of a file sent as latin1; browsers send UTF-8. */
export function decodedName(sent: string): string {
  const utf8 = Buffer.from(sent, 'latin1').toString('utf8');
  return utf8.includes('\uFFFD') ? sent : utf8;
}

/** The name as given, every alphabet included, without what a file name cannot hold on Windows or Linux. */
function fileNameFor(name: string): { base: string; ext: string } {
  const ext = path.extname(name);
  let base = path.basename(name, ext).normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').trim();
  while (Buffer.byteLength(base) > 200) base = [...base].slice(0, -1).join('');
  return { base: base || 'song', ext: ext.toLowerCase() };
}

async function isSameFile(a: string, b: string): Promise<boolean> {
  const [sa, sb] = await Promise.all([stat(a), stat(b)]);
  if (sa.size !== sb.size) return false;
  const other = createReadStream(b)[Symbol.asyncIterator]();
  let left = Buffer.alloc(0);
  for await (const chunk of createReadStream(a)) {
    while (left.length < chunk.length) {
      const next = await other.next();
      if (next.done) return false;
      left = Buffer.concat([left, next.value]);
    }
    if (!left.subarray(0, chunk.length).equals(chunk)) { await other.return?.(); return false; }
    left = left.subarray(chunk.length);
  }
  return true;
}

/**
 * Gives a song just received (`received`, a temporary file) its name in `dir`, and returns it. A name taken by another song gets "-2"; the
 * same song sent again takes the place it already has, also under the name the Studio gave it up to 3.6.1 ("été" was "__t__").
 * `sent`: the name as multer reads it.
 */
export async function keepSong(received: string, dir: string, sent: string): Promise<string> {
  const { base, ext } = fileNameFor(decodedName(sent));
  const former = `${path.basename(sent, path.extname(sent)).replace(/[^a-zA-Z0-9_\-. ]/g, '_')}${ext}`;
  const taken = async (candidate: string) => existsSync(path.join(dir, candidate)) && await isSameFile(received, path.join(dir, candidate));
  if (await taken(former)) { await rm(received); return former; }
  for (let n = 1; ; n++) {
    const candidate = `${base}${n > 1 ? `-${n}` : ''}${ext}`;
    if (!existsSync(path.join(dir, candidate))) {
      await rename(received, path.join(dir, candidate));
      return candidate;
    }
    if (await taken(candidate)) { await rm(received); return candidate; }
  }
}

export type DatasetSample = Record<string, unknown> & { audio_path: string; filename: string; duration: number; custom_tag: string };

/** Something was written about it, by hand or by "Auto-label". */
function isDescribed(s: Record<string, unknown>): boolean {
  return Boolean(s.labeled || s.caption || s.genre || s.prompt_override || s.bpm || s.keyscale || s.timesignature || s.formatted_lyrics
    || (s.lyrics && s.lyrics !== '[Instrumental]' && s.lyrics !== s.raw_lyrics));
}

/**
 * The samples of a dataset built again, with what the file of the same name says of the songs still there. That file is first copied to
 * `<name>.json.bak`: the songs no longer in the folder are only there. A file with nothing written in it does not replace an earlier copy.
 */
export async function keepDescriptions(jsonPath: string, samples: DatasetSample[]): Promise<{ samples: DatasetSample[]; genreRatio: number }> {
  if (!existsSync(jsonPath)) return { samples, genreRatio: 0 };
  let described: Array<Record<string, unknown>>;
  let genreRatio = 0;
  try {
    const before = JSON.parse(await readFile(jsonPath, 'utf-8'));
    described = (before.samples as Array<Record<string, unknown>>).filter(isDescribed);
    genreRatio = Number(before.metadata?.genre_ratio) || 0;
  } catch {
    await copyFile(jsonPath, `${jsonPath}.bak`); // unreadable: put aside as it is
    return { samples, genreRatio };
  }
  if (described.length) await copyFile(jsonPath, `${jsonPath}.bak`);
  const byPath = new Map(described.map((s) => [path.resolve(String(s.audio_path ?? '')), s]));
  // Same name, and the song it was about is no longer in its place: the folder was moved.
  const moved = new Map(described.filter((s) => !existsSync(String(s.audio_path ?? ''))).map((s) => [s.filename, s]));
  return {
    genreRatio,
    samples: samples.map((fresh) => {
      const before = byPath.get(path.resolve(fresh.audio_path)) ?? moved.get(fresh.filename);
      if (!before) return fresh;
      const { audio_path, filename, duration, custom_tag } = fresh;
      return { ...fresh, ...before, audio_path, filename, duration, custom_tag };
    }),
  };
}
