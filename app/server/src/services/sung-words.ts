// services/sung-words.ts
//
// The words written under the notes of a score: those of the lyrics, each at the moment Whisper hears it. The same alignment as
// the word-by-word karaoke; a song without lyrics gets the words as they were heard.
import { alignLyrics } from './lyrics-align.js';
import type { TimedWord } from './lyrics-structure.js';
import { wordStartsPerLine } from './word-timing.js';

export interface SungWord { text: string; time: number }
export interface SungWords { words: SungWord[]; /** Lyric words that were heard, and lyric words in all. */ matched: number; total: number }

const round = (seconds: number) => Math.round(seconds * 100) / 100;

export function sungWords(lyrics: string, heard: TimedWord[]): SungWords {
  const aligned = alignLyrics(lyrics, heard);
  const lines = aligned.lines.filter((l) => !l.isSection);
  if (aligned.totalWords === 0) {
    const words = heard.map((w) => ({ text: w.word.trim(), time: round(w.start) })).filter((w) => w.text);
    return { words, matched: words.length, total: words.length };
  }
  const split = lines.map((l) => l.text.split(/\s+/).filter(Boolean));
  // The last line has nothing after it: as long as its words take, unhurried.
  const ends = lines.map((l, i) => lines[i + 1]?.time ?? l.time + 2 + split[i].length * 0.9);
  const starts = wordStartsPerLine(lines, ends, heard);
  const words = split.flatMap((line, i) => line.map((text, k) => ({
    text, time: round(starts[i]?.[k] ?? lines[i].time + ((ends[i] - lines[i].time) * 0.9 * k) / line.length),
  })));
  return { words, matched: aligned.matchedWords, total: aligned.totalWords };
}
