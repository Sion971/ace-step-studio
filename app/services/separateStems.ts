// services/separateStems.ts
//
// The stems of a song, separated on the server (Demucs, routes/demucs.ts), and the name each one is shown under.
import type { TranslationKey } from '../i18n/translations';
import { fileOf } from './audioApi';
import { request } from './request';

export interface SeparateResponse {
  success: boolean;
  model?: string;
  elapsedSeconds?: number;
  /** Where each stem can be read. The server may let go of them after half an hour without use. */
  stems?: Record<string, string>;
  /** Voice and instrumental: the passages (start, end) without words, given back to the instrumental. */
  wordless?: [number, number][];
  error?: string;
}

const STEM_LABELS: Record<string, TranslationKey> = {
  drums: 'trackDrums', bass: 'trackBass', other: 'stemOther', vocals: 'trackVocals', guitar: 'trackGuitar', piano: 'stemPiano', instrumental: 'stemInstrumental',
};
export const stemLabel = (name: string, t: (key: TranslationKey) => string): string =>
  (STEM_LABELS[name] ? t(STEM_LABELS[name]) : name);

/** The moments a word is sung, in seconds (Whisper, once a song); none when they cannot be known. */
export async function sungWordTimes(audioUrl: string, lyrics: string, token: string | null): Promise<number[]> {
  try {
    const data = await request<{ words?: { time: number }[]; heard?: number[] }>('/api/sung-words', { method: 'POST', body: { audioUrl, lyrics }, token });
    return [...new Set([...(data.words ?? []).map(w => w.time), ...(data.heard ?? [])])].sort((a, b) => a - b);
  } catch {
    return [];
  }
}

/** `count`: the stems wanted, or 'voice' for the vocals alone, by the model tuned for them (faster and cleaner),
 *  or 2 for the voice and the instrumental (`words`: the moments a word is sung, see sungWordTimes).
 *  What it throws is said by failureText (request.ts). */
export async function separateStems(audioUrl: string, count: 2 | 4 | 6 | 'voice', words: number[] = []): Promise<SeparateResponse> {
  // The song comes from the Studio's own address, not from a file of the user: read here, then sent as the route expects.
  const audio = await fileOf(audioUrl);
  const form = new FormData();
  form.append('audio', audio, 'input.audio');
  form.append('stems', String(count));
  if (words.length > 0) form.append('words', JSON.stringify(words));
  return request<SeparateResponse>('/api/demucs/separate', { method: 'POST', body: form });
}
