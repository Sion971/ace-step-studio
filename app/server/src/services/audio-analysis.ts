// services/audio-analysis.ts
//
// "Analyser l'audio" : ce que le moteur comprend d'un morceau (description du style, paroles, BPM, tonalite, mesure,
// duree, langue). Le moteur convertit l'audio en codes, puis son modele de langage les lit (POST /v1/studio/analyze, le
// meme code que « Analyze » de sa page).

import type { EngineAnalysis } from './engine-service.js';

export interface AudioAnalysis {
  /** The language model was loaded and answered. False: only the codes were made (nothing to show). */
  available: boolean;
  /** The engine's own status line (also the reason when `available` is false). */
  status: string;
  caption: string;
  lyrics: string;
  bpm: number | null;
  duration: number | null;
  keyScale: string;
  language: string;
  timeSignature: string;
  /** Where the lyrics and the language come from: the song itself when it was made here, Whisper (a real transcription) or, when absent, the language model (an estimate). */
  lyricsSource?: 'song' | 'whisper' | 'model';
  /** The lyrics heard by Whisper as synchronised lyrics (LRC), for the video and the player of an imported audio. */
  lrc?: string;
  /** The words Whisper heard, as [start in seconds, word]: lyrics corrected by hand are timed again from them (lyrics-align.ts). */
  words?: Array<[number, string]>;
  /** The lyrics were corrected by hand in the analysis window (the LRC then follows the corrected text). */
  lyricsEdited?: boolean;
}

/** The words of a Whisper result in the compact form kept with the analysis (times to the hundredth of a second). */
export const compactWords = (words: Array<{ start: number; word: string }>): Array<[number, string]> =>
  words.map((w) => [Math.round(w.start * 100) / 100, w.word]);

/** Back to the form lyrics-align.ts reads. */
export const expandWords = (words: Array<[number, string]>): Array<{ start: number; end: number; word: string }> =>
  words.filter((w) => Array.isArray(w) && Number.isFinite(w[0]) && typeof w[1] === 'string').map(([start, word]) => ({ start, end: start, word }));

const text = (v: unknown): string => (typeof v === 'string' && v.trim().toUpperCase() !== 'N/A' ? v.trim() : '');
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Turns the engine's answer into the Studio's: "N/A" and empty values are nothing. */
export function parseAnalysis(data: unknown): AudioAnalysis {
  const d: Partial<Record<keyof EngineAnalysis, unknown>> = data && typeof data === 'object' ? data : {};
  const bpm = num(d.bpm);
  const analysis: AudioAnalysis = {
    available: false,
    status: text(d.status),
    caption: text(d.caption),
    lyrics: text(d.lyrics),
    bpm: bpm === null ? null : Math.round(bpm),
    duration: num(d.duration),
    keyScale: text(d.key_scale),
    language: text(d.language),
    timeSignature: text(d.time_signature),
  };
  analysis.available = Boolean(
    analysis.caption || analysis.lyrics || analysis.bpm || analysis.keyScale || analysis.timeSignature || analysis.language,
  );
  return analysis;
}

export interface AnalysisDeps {
  /** The local file the engine reads, or null. */
  preparePath: (audioUrl: string) => Promise<string | null>;
  analyze: (path: string) => Promise<unknown>;
  /** The length of the file in seconds, 0 when unknown. */
  measure?: (path: string) => Promise<number>;
}

/** The audio asked about is not there. */
export class AudioNotFound extends Error {}

export async function analyzeAudio(audioUrl: string, deps: AnalysisDeps): Promise<AudioAnalysis> {
  const file = await deps.preparePath(audioUrl);
  if (!file) throw new AudioNotFound('Audio file not found');
  const analysis = parseAnalysis(await deps.analyze(file));
  // The language model only estimates the length: 4:11 for a file of 4:35.
  return { ...analysis, duration: (await deps.measure?.(file)) || analysis.duration };
}

/** A song made here has its own lyrics: better than what Whisper hears of them, mistakes included. */
export const withSongLyrics = (analysis: AudioAnalysis, song: { lyrics: string; language: string | null }): AudioAnalysis => ({
  ...analysis, available: true, lyrics: song.lyrics, language: song.language || analysis.language, lyricsSource: 'song',
});

export interface WhisperDeps {
  /** The audio file's bytes and name, or null when it cannot be read. */
  readAudio: () => Promise<{ buffer: Buffer; name: string } | null>;
  /** null: Whisper is missing or failed. */
  transcribe: (buffer: Buffer, name: string) => Promise<{ text: string; language: string; lrc?: string; words?: Array<{ start: number; word: string }> } | null>;
}

/**
 * The language model invents lyrics (often in English for a song in another language). When Whisper is installed, its transcription
 * replaces them, and its recognised language replaces the model's. An empty transcription means no words were heard: no lyrics.
 * When Whisper is missing or fails, the model's estimate stays, marked as such.
 */
export async function withWhisperLyrics(analysis: AudioAnalysis, deps: WhisperDeps): Promise<AudioAnalysis> {
  try {
    const audio = await deps.readAudio();
    const heard = audio ? await deps.transcribe(audio.buffer, audio.name) : null;
    if (heard) {
      return {
        ...analysis,
        lyrics: heard.text,
        language: heard.language || analysis.language,
        lyricsSource: 'whisper',
        ...(heard.text && heard.lrc ? { lrc: heard.lrc } : {}),
        ...(heard.text && heard.words?.length ? { words: compactWords(heard.words) } : {}),
        available: analysis.available || Boolean(heard.text || heard.language),
      };
    }
  } catch (error) {
    console.warn('[Analysis] Whisper step failed:', error);
  }
  return { ...analysis, lyricsSource: 'model' };
}
