// services/song-words.ts
//
// Whisper listens to a song in the sung language saved with it. That language is easily wrong (English is the default of a new
// install): French heard as English gives almost none of the words. When too few words of the lyrics are recognised, Whisper listens
// once more and finds the language itself; the better of the two is kept.
import { alignLyrics } from './lyrics-align.js';
import type { TimedWord } from './lyrics-structure.js';
import { transcribeWordsWithWhisper, whisperLanguageArgs, type WhisperWords } from './whisper.js';

/** Share of the lyrics' words that must be recognised for the words heard to be of use. */
export const MIN_HEARD_SHARE = 0.25;

/** Share of the lyrics' words found among those heard; null when there are no written words to compare with. */
export function heardShare(lyrics: string | null | undefined, words: TimedWord[]): number | null {
  if (!lyrics?.trim()) return null;
  const { matchedWords, totalWords } = alignLyrics(lyrics, words);
  return totalWords ? matchedWords / totalWords : null;
}

const isTooLittle = (share: number | null): boolean => share !== null && share < MIN_HEARD_SHARE;

interface HearOptions {
  language: string | null;
  lyrics?: string | null;
  signal?: AbortSignal;
  /** Words already heard in the saved language, of too little use: only the language found by Whisper is left to try. */
  before?: WhisperWords;
  transcribe?: typeof transcribeWordsWithWhisper;
}

/** `isFinal`: listening again would change nothing. null: Whisper is missing or failed. */
export async function hearSong(audio: Buffer, name: string, opts: HearOptions): Promise<(WhisperWords & { isFinal: boolean }) | null> {
  const transcribe = opts.transcribe ?? transcribeWordsWithWhisper;
  const first = opts.before ?? await transcribe(audio, name, opts.language, opts.signal);
  if (!first) return null;
  const share = heardShare(opts.lyrics, first.words);
  const hasOwnChoice = whisperLanguageArgs(opts.language).length === 0;
  if (!isTooLittle(share) || (hasOwnChoice && !opts.before)) return { ...first, isFinal: true };
  if (opts.signal?.aborted) return { ...first, isFinal: false };
  console.log(`[Whisper] few words of the lyrics recognised in "${opts.language ?? first.language}": listening again, the language left to Whisper.`);
  const second = await transcribe(audio, name, null, opts.signal);
  if (!second) return { ...first, isFinal: false };
  const isBetter = (heardShare(opts.lyrics, second.words) ?? 0) > (share ?? 0);
  return { ...(isBetter ? second : first), isFinal: true };
}

/** True when words kept for this song are worth another listening (see `hearSong`). */
export const isWorthHearingAgain = (lyrics: string | null | undefined, words: TimedWord[]): boolean => isTooLittle(heardShare(lyrics, words));
