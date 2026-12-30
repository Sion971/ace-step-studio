// services/audioAnalysis.ts
//
// "Analyser l'audio" : ce que le moteur comprend d'un morceau importe (style, paroles, BPM, tonalite, mesure, duree,
// langue), et comment le reporter dans les champs de l'onglet Creer.

import { request, RequestError } from './request';

export interface AudioAnalysis {
  available: boolean;
  status: string;
  caption: string;
  lyrics: string;
  bpm: number | null;
  duration: number | null;
  keyScale: string;
  language: string;
  timeSignature: string;
  /** song: the written lyrics of a song made here. Whisper: a real transcription. model: the language model's estimate (often wrong). */
  lyricsSource?: 'song' | 'whisper' | 'model';
  /** Whisper's lyrics with their times (LRC): the synchronised lyrics of an imported audio. */
  lrc?: string;
}

export type AnalysisFieldId = 'caption' | 'lyrics' | 'bpm' | 'keyScale' | 'timeSignature' | 'duration' | 'language';

export class AnalysisError extends Error {
  constructor(public code: 'busy' | 'failed', message: string) {
    super(message);
  }
}

const refused = (error: unknown): never => {
  if (!(error instanceof RequestError)) throw error;
  throw error.status === 409 ? new AnalysisError('busy', 'busy') : new AnalysisError('failed', error.message);
};

/** `saved`: the analysis was also kept with the imported audio (it then shows in the song details). */
export async function analyzeAudio(audioUrl: string, token: string, signal?: AbortSignal): Promise<{ analysis: AudioAnalysis; saved: boolean }> {
  const { analysis, saved } = await request<{ analysis?: AudioAnalysis; saved?: boolean }>('/api/audio-analysis', { method: 'POST', body: { audioUrl }, token, signal }).catch(refused);
  if (!analysis) throw new AnalysisError('failed', 'no analysis');
  return { analysis, saved: Boolean(saved) };
}

/**
 * Keeps lyrics corrected by hand with the imported audio: its analysis takes the corrected text and its synchronised lyrics (the
 * video's) are timed again from the words Whisper heard. `retimed` false: too few words found, the previous timing is kept.
 */
export async function saveCorrectedLyrics(audioUrl: string, lyrics: string, token: string): Promise<{ saved: boolean; retimed: boolean }> {
  const { saved, retimed } = await request<{ saved?: boolean; retimed?: boolean }>('/api/audio-analysis/lyrics', { method: 'POST', body: { audioUrl, lyrics }, token }).catch(refused);
  return { saved: Boolean(saved), retimed: Boolean(retimed) };
}

/** The language model's lyrics and language are an estimate (often wrong outside English / Chinese): not checked by default. */
export const APPROXIMATE_FIELDS: ReadonlySet<AnalysisFieldId> = new Set(['lyrics', 'language']);

/** Lyrics and language are an estimate unless they are the song's own or Whisper transcribed them. */
export const isApproximate = (id: AnalysisFieldId, a: AudioAnalysis): boolean => APPROXIMATE_FIELDS.has(id) && a.lyricsSource !== 'whisper' && a.lyricsSource !== 'song';

/** The fields that actually have a value, in display order. */
export function availableFields(a: AudioAnalysis): AnalysisFieldId[] {
  const out: AnalysisFieldId[] = [];
  if (a.caption) out.push('caption');
  if (a.lyrics) out.push('lyrics');
  if (a.bpm) out.push('bpm');
  if (a.keyScale) out.push('keyScale');
  if (a.timeSignature) out.push('timeSignature');
  if (a.duration) out.push('duration');
  if (a.language) out.push('language');
  return out;
}

/** The engine takes the time signature as a number (2, 3, 4, 6); "4/4" and "6/8" are reduced to it. */
export function timeSignatureValue(text: string): string {
  const m = /^\s*(\d+)/.exec(text);
  return m ? m[1] : '';
}

export interface AnalysisSetters {
  setStyle: (v: string) => void;
  setLyrics: (v: string) => void;
  setBpm: (v: number) => void;
  setKeyScale: (v: string) => void;
  setTimeSignature: (v: string) => void;
  setDuration: (v: number) => void;
  setVocalLanguage: (v: string) => void;
}

/** Writes the chosen fields into the form. */
export function applyAnalysis(a: AudioAnalysis, chosen: ReadonlySet<AnalysisFieldId>, s: AnalysisSetters): void {
  if (chosen.has('caption') && a.caption) s.setStyle(a.caption);
  if (chosen.has('lyrics') && a.lyrics) s.setLyrics(a.lyrics);
  if (chosen.has('bpm') && a.bpm) s.setBpm(a.bpm);
  if (chosen.has('keyScale') && a.keyScale) s.setKeyScale(a.keyScale);
  if (chosen.has('timeSignature')) {
    const v = timeSignatureValue(a.timeSignature);
    if (v) s.setTimeSignature(v);
  }
  if (chosen.has('duration') && a.duration) s.setDuration(Math.round(a.duration));
  if (chosen.has('language') && a.language && a.language !== 'unknown') s.setVocalLanguage(a.language);
}
