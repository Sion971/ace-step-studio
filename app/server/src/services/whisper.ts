// services/whisper.ts
//
// Transcription of the lyrics with the `whisper` command (openai-whisper), when it is installed.
import path from 'path';
import os from 'os';
import { existsSync, realpathSync, promises as fs } from 'fs';
import { spawn, type ChildProcess } from 'child_process';
import { fileURLToPath } from 'url';
import { structureLyrics, wordsToLines, type TimedLine, type TimedWord } from './lyrics-structure.js';
import { toLrc } from './lyrics-align.js';
import { isCpuMode } from './hardware-mode.js';
import { work, type Held } from './work.js';

const EXE = process.platform === 'win32' ? '.exe' : '';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/** Where `whisper` can be: WHISPER_PATH, the Studio's own Python environment (where `pip install openai-whisper` puts it), then PATH. */
export function whisperSearchDirs(env: NodeJS.ProcessEnv = process.env, root: string = REPO_ROOT): string[] {
  const binDir = process.platform === 'win32' ? 'Scripts' : 'bin';
  const dirs: string[] = [];
  if (env.WHISPER_PATH) dirs.push(env.WHISPER_PATH);
  for (const venv of ['.venv', 'venv', 'env']) dirs.push(path.join(root, venv, binDir));
  dirs.push(path.join(root, 'python_embeded', 'Scripts'), path.join(root, 'python', 'Scripts'));
  dirs.push(...(env.PATH || '').split(path.delimiter).filter(Boolean));
  return dirs;
}

let warnedMissing = false;

export const findWhisperExecutable = async (): Promise<string | null> => {
  if (process.env.WHISPER_CMD) return process.env.WHISPER_CMD;
  for (const dir of whisperSearchDirs()) {
    for (const name of EXE ? ['whisper.exe', 'whisper'] : ['whisper']) {
      const candidate = path.join(dir, name);
      try {
        await fs.access(candidate);
        return candidate;
      } catch {
        // ignore
      }
    }
  }
  if (!warnedMissing) {
    warnedMissing = true;
    console.warn('[Whisper] not found: lyrics cannot be transcribed. Install it in the Studio environment (pip install openai-whisper) or set WHISPER_PATH / WHISPER_CMD.');
  }
  return null;
};

/**
 * How to run it: through scripts/whisper_cli.py, which also reads the audio when Windows refuses ffmpeg, with the Python of the
 * environment Whisper is in (pipx puts only a link to it on the PATH). Outside an environment, the Python beside the command may
 * be another one, without Whisper: the command runs as it is, as does WHISPER_CMD.
 */
export function whisperCommand(whisper: string, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  if (process.env.WHISPER_CMD) return { command: whisper, args: [] };
  let real = whisper;
  try { real = realpathSync(whisper); } catch { /* the path as given */ }
  const dir = path.dirname(real);
  const python = path.join(dir, platform === 'win32' ? 'python.exe' : 'python');
  const script = path.join(REPO_ROOT, 'app', 'server', 'scripts', 'whisper_cli.py');
  const isEnvironment = existsSync(path.join(dir, '..', 'pyvenv.cfg')) && existsSync(python);
  return isEnvironment ? { command: python, args: [script] } : { command: whisper, args: [] };
}

/** `base` is quick but mishears sung words ("l'agneau" → "l'anio"); `small` is the default. WHISPER_MODEL can name another (tiny, base, small, medium, large). */
export const whisperModel = (env: NodeJS.ProcessEnv = process.env): string => {
  const wanted = (env.WHISPER_MODEL || '').trim();
  return /^[a-z0-9._-]+$/i.test(wanted) ? wanted : 'small';
};

export interface WhisperResult {
  /** The lyrics, one line per sung phrase, with [Verse] / [Chorus]... when the pauses and repetitions allow ("" when nothing was heard). */
  text: string;
  /** The language Whisper recognised ("fr", "en"...), or "". */
  language: string;
  /** The same phrases as synchronised lyrics (LRC), each at the time it is heard; absent when Whisper gave no times. */
  lrc?: string;
  /** Every word heard with its time: lets lyrics corrected by hand be timed again without running Whisper a second time. */
  words?: TimedWord[];
}

/**
 * Where nobody sings, Whisper writes what ends many of the films it learned from: the credits of the subtitles ("Sous-titres réalisés
 * par la communauté d'Amara.org", "Редактор субтитров…") or the goodbye of a video ("Merci d'avoir regardé cette vidéo !").
 */
const SUBTITLE_CREDITS = /amara\.org|^\W*sous-titr(?:age|es)\b.*(?:réalis|société|communauté|radio-canada|\bst\b)|^\W*subtitl(?:es|ed|ing) by\b|редактор субтитров|субтитры (?:сделал|создавал|подготов)|^\W*merci d['’]avoir regardé (?:cette|la|ma) vidéo\W*$|^\W*thanks? (?:you )?for watching\W*$/i;

interface Segment {
  text?: unknown;
  avg_logprob?: unknown;
  temperature?: unknown;
  words?: Array<{ probability?: unknown }>;
}

/** "Oh oh", "la la la", "mmh": a voice, but no words. */
const VOICE_WITHOUT_WORDS = /^(?:a+h*|o+h+|e+h+|u+h+|ou+h+|h+[ue]*m+|m+h*|w?h?o+a+h*|la+|na+|da+|h?e+y+|yeah+)$/i;
const isWithoutWords = (text: unknown): boolean => {
  const words = typeof text === 'string' ? text.match(/[\p{L}\p{N}]+/gu) ?? [] : [];
  return words.length > 0 && words.every((w) => VOICE_WITHOUT_WORDS.test(w));
};

/**
 * Its words are hardly believed (sung ones are at 0.6 and more; "You" in an instrumental was at 0.01, "Je l'aime" in a hummed intro at
 * 0.38). Or Whisper was not satisfied with its first attempt (it then draws words at random, `temperature`) or with the last one
 * (`avg_logprob` below its own bar), and the phrase is more often wrong than right, or has no words.
 */
function isDoubtful(segment: Segment): boolean {
  const sure = (Array.isArray(segment?.words) ? segment.words : []).map((w) => Number(w?.probability)).filter(Number.isFinite);
  if (!sure.length) return false;
  const mean = sure.reduce((a, b) => a + b, 0) / sure.length;
  const isHardToHear = Number(segment?.avg_logprob) < -1 || Number(segment?.temperature) > 0;
  return mean < 0.4 || (isHardToHear && (mean < 0.5 || isWithoutWords(segment?.text)));
}

/**
 * The segments of Whisper's JSON file without the subtitle credits, those with no letter ("..."), nor the doubtful phrases before the
 * first sure one and after the last: an intro without a voice gave "chacune", an instrumental "You". In the middle of a song, a doubtful
 * phrase is hard singing: kept. Nothing but "ah" and "oh" from start to end: no lyrics.
 */
function sungSegments<T extends Segment>(segments: T[] | undefined): T[] {
  const sung = (Array.isArray(segments) ? segments : [])
    .filter((s) => typeof s?.text !== 'string' || (/[\p{L}\p{N}]/u.test(s.text) && !SUBTITLE_CREDITS.test(s.text.trim())));
  if (sung.every((s) => isWithoutWords(s?.text))) return [];
  const sure = sung.map((s) => !isDoubtful(s));
  return sure.includes(true) ? sung.slice(sure.indexOf(true), sure.lastIndexOf(true) + 1) : [];
}

/** What Whisper's JSON file says: the lyrics (phrases, grouped into sections) and the language. */
export function parseWhisperJson(raw: string): WhisperResult | null {
  try {
    const data = JSON.parse(raw) as { text?: unknown; language?: unknown; segments?: Array<{ text?: unknown; avg_logprob?: unknown; temperature?: unknown; start?: unknown; end?: unknown; words?: Array<{ word?: unknown; start?: unknown; end?: unknown; probability?: unknown }> }> };
    const segments = sungSegments(data.segments);
    const segmentLines: TimedLine[] = segments.map((s) => ({ start: Number(s?.start), end: Number(s?.end), text: typeof s?.text === 'string' ? s.text : '' }));
    // The words carry the real pauses (the segments follow each other without a gap).
    const words: TimedWord[] = segments.flatMap((s) => (Array.isArray(s?.words) ? s.words : []))
      .map((w) => ({ start: Number(w?.start), end: Number(w?.end), word: typeof w?.word === 'string' ? w.word : '' }))
      .filter((w) => w.word.trim() && Number.isFinite(w.start) && Number.isFinite(w.end));
    const timed: TimedLine[] = words.length >= 2 ? wordsToLines(words) : segmentLines;
    if (process.env.WHISPER_DEBUG === '1') {
      console.log(`[Whisper] ${words.length ? 'phrases from the words' : 'segments (no word times)'}:\n` + timed.map((s) => `  ${Number(s.start).toFixed(1)}-${Number(s.end).toFixed(1)}  ${s.text.trim()}`).join('\n'));
    }
    // The [Verse] / [Chorus] tags are only a guess: WHISPER_SECTIONS=1 turns them on, otherwise the stanzas are just separated by a blank line.
    const structured = structureLyrics(timed, process.env.WHISPER_SECTIONS === '1');
    const text = structured || (timed.length || (Array.isArray(data.segments) && data.segments.length) ? '' : typeof data.text === 'string' ? data.text.trim() : '');
    // An imported audio has no LRC from the engine: the phrases Whisper heard, with their times, make one.
    const lrc = toLrc(timed
      .filter((l) => Number.isFinite(l.start) && l.text.trim())
      .map((l) => ({ time: l.start, text: l.text.trim(), isSection: false, heard: true })));
    const result: WhisperResult = { text, language: typeof data.language === 'string' ? data.language : '' };
    if (lrc) result.lrc = lrc;
    if (words.length) result.words = words;
    return result;
  } catch {
    return null;
  }
}

/** One transcription at a time: two at once fight over the card and over the first download of the model (that made the first run fail). */
let queue: Promise<unknown> = Promise.resolve();

/** null: Whisper is missing or failed. A result with an empty text: it ran and heard no words. */
export const transcribeWithWhisperDetailed = (buffer: Buffer, originalFilename: string, signal?: AbortSignal): Promise<WhisperResult | null> => {
  const run = queue.then(async () => {
    const raw = await runWhisper(buffer, originalFilename, signal);
    return raw === null ? null : parseWhisperJson(raw);
  });
  queue = run.catch(() => undefined);
  return run;
};

export interface WhisperWords {
  /** Every word heard, with its start and end in seconds. */
  words: TimedWord[];
  /** The language Whisper recognised, or "". */
  language: string;
}

/** The words of Whisper's JSON file, in order, with their times. */
export function parseWhisperWords(raw: string): WhisperWords | null {
  try {
    const data = JSON.parse(raw) as { language?: unknown; segments?: Array<{ text?: unknown; avg_logprob?: unknown; temperature?: unknown; words?: Array<{ word?: unknown; start?: unknown; end?: unknown; probability?: unknown }> }> };
    const segments = sungSegments(data.segments);
    const words: TimedWord[] = segments.flatMap((s) => (Array.isArray(s?.words) ? s.words : []))
      .map((w) => ({ start: Number(w?.start), end: Number(w?.end), word: typeof w?.word === 'string' ? w.word : '' }))
      .filter((w) => w.word.trim() && Number.isFinite(w.start) && Number.isFinite(w.end));
    return { words, language: typeof data.language === 'string' ? data.language : '' };
  } catch {
    return null;
  }
}

/** Whisper's language codes are ISO 639-1 ("fr", "en"...); "unknown" or anything else lets Whisper detect it. */
export const whisperLanguageArgs = (language?: string | null): string[] =>
  language && /^[a-z]{2,3}$/.test(language) && language !== 'unknown' ? ['--language', language] : [];

/** The words of a song with their times, for timing its written lyrics. null: Whisper is missing or failed. */
export const transcribeWordsWithWhisper = (buffer: Buffer, originalFilename: string, language?: string | null, signal?: AbortSignal): Promise<WhisperWords | null> => {
  const run = queue.then(async () => {
    const raw = await runWhisper(buffer, originalFilename, signal, whisperLanguageArgs(language));
    return raw === null ? null : parseWhisperWords(raw);
  });
  queue = run.catch(() => undefined);
  return run;
};

/** Runs Whisper on the audio and returns its JSON file as text, or null when Whisper is missing or failed. */
const runWhisper = async (buffer: Buffer, originalFilename: string, signal?: AbortSignal, extraArgs: string[] = []): Promise<string | null> => {
  const whisperCmd = await findWhisperExecutable();
  if (!whisperCmd) return null;

  let held: Held | undefined;
  let running: ChildProcess | undefined;
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-'));
  const ext = path.extname(originalFilename) || '.mp3';
  const inputPath = path.join(tempDir, `input${ext}`);
  const outputDir = path.join(tempDir, 'out');

  try {
    await fs.mkdir(outputDir, { recursive: true });
    await fs.writeFile(inputPath, buffer);

    const args = [
      inputPath,
      '--model', whisperModel(),
      '--condition_on_previous_text', 'False',
      '--word_timestamps', 'True',
      '--output_format', 'json',
      '--output_dir', outputDir,
      '--fp16', 'False',
      ...extraArgs
    ];

    const run = whisperCommand(whisperCmd);
    let isOnProcessor = work.isCardTaken();
    if (isOnProcessor) console.log('[Whisper] the card is taken: on the processor, slower.');
    const startedAt = Date.now();
    held = work.begin('whisper', { card: !isOnProcessor && !isCpuMode(), stop: () => running?.kill() });
    let errTail = '';
    let outTail = '';
    let isWithoutFfmpeg = false;
    const start = () => new Promise<void>((resolve, reject) => {
      errTail = '';
      outTail = '';
      if (signal?.aborted) {
        reject(new Error('Transcription cancelled'));
        return;
      }
      const proc = spawn(run.command, [...run.args, ...args, ...(isOnProcessor ? ['--device', 'cpu'] : [])], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      running = proc;
      proc.stdout?.on('data', (d: Buffer) => { outTail = (outTail + d.toString()).slice(-800); });
      // Long enough for PyTorch's whole message on a lack of memory, which starts with the words looked for.
      proc.stderr?.on('data', (d: Buffer) => {
        isWithoutFfmpeg ||= d.includes('[Whisper] ffmpeg');
        // The model being fetched (minutes on a slow line), the language found: said at once.
        for (const line of d.toString().split('\n')) if (/^\[Whisper\] the (?:model|language|opening) /.test(line)) console.log(line.trim());
        errTail = (errTail + d.toString()).slice(-4000);
      });
      const handleAbort = () => {
        proc.kill('SIGTERM');
        reject(new Error('Transcription cancelled'));
      };
      signal?.addEventListener('abort', handleAbort, { once: true });
      proc.on('error', reject);
      proc.on('close', (code) => {
        signal?.removeEventListener('abort', handleAbort);
        if (code === 0) resolve();
        else reject(new Error(`Whisper exited with code ${code}${errTail.trim() ? `: ${errTail.trim().split('\n').slice(-3).join(' | ')}` : ''}`));
      });
    });
    const resultFile = async () => (await fs.readdir(outputDir)).find((file) => file.endsWith('.json'));

    // A small card may have no room for the model, or run out during the song: Whisper then skips the file and ends without an error code.
    let failure: unknown;
    try { await start(); } catch (error) { failure = error; }
    if (!signal?.aborted && !isOnProcessor && !(await resultFile()) && /out of memory|OutOfMemoryError/i.test(errTail + outTail)) {
      console.log('[Whisper] not enough memory on the card: again on the processor, slower.');
      failure = undefined;
      isOnProcessor = true;
      held.leaveCard();
      await start();
    }
    if (failure) throw failure;

    const jsonFile = await resultFile();
    if (isWithoutFfmpeg) console.log('[Whisper] ffmpeg could not read the audio (refused by Windows?): read without it.');
    if (!jsonFile) {
      // Whisper skips a file it cannot read, and ends as if all went well.
      console.warn(`[Whisper] ended without a result: ${`${outTail}\n${errTail}`.trim().split('\n').slice(-6).join(' | ') || 'no message'}`);
      return null;
    }
    console.log(`[Whisper] done in ${((Date.now() - startedAt) / 1000).toFixed(1)} s, ${whisperModel()} model, on the ${isOnProcessor || isCpuMode() ? 'processor' : 'card'}`);
    return await fs.readFile(path.join(outputDir, jsonFile), 'utf8');
  } catch (error) {
    // Stopped by the user (window closed): not a failure.
    if (signal?.aborted) console.log('[Whisper] stopped.');
    else console.warn('Whisper transcription failed:', error);
    return null;
  } finally {
    held?.end();
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
};

/** The lyrics only (what the upload route has always returned); null when missing, failed or nothing heard. */
export const transcribeWithWhisper = async (buffer: Buffer, originalFilename: string, signal?: AbortSignal): Promise<string | null> => {
  const result = await transcribeWithWhisperDetailed(buffer, originalFilename, signal);
  return result?.text || null;
};
