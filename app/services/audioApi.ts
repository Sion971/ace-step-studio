// services/audioApi.ts: an audio file read by the page, and what the server makes of one (routes/loudnorm.ts, midi.ts, sung-words.ts).
import type { SungWord } from '../components/scoreLyrics';
import { request, RequestError, send } from './request';

/** The audio at this address, a song's or a stem's. An error page is not given as if it were the audio. */
export async function fileOf(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new RequestError(response.status, response.status === 404 || response.status === 410 ? { code: 'file_gone' } : null);
  return response.blob();
}

export const audioApi = {
  /** The audio at the asked loudness, and its levels before and after as the server writes them. */
  normalize: async (form: FormData): Promise<{ audio: Blob; original: string | null; result: string | null }> => {
    const response = await send('/api/loudnorm/normalize', { method: 'POST', body: form });
    return { audio: await response.blob(), original: response.headers.get('X-Original-LUFS'), result: response.headers.get('X-Result-LUFS') };
  },
  /** The MIDI file; null when no note was heard (the server then answers in JSON). `voice`: the voice of a separation. */
  toMidi: async (audio: Blob, voice: boolean): Promise<Blob | null> => {
    const form = new FormData();
    form.append('audio', audio, 'input.audio');
    if (voice) form.append('voice', '1');
    const response = await send('/api/midi/convert', { method: 'POST', body: form });
    return response.headers.get('Content-Type')?.includes('application/json') ? null : response.blob();
  },
  /** The song's words, each with the moment it is sung. */
  sungWords: async (audioUrl: string, lyrics: string, token: string | null | undefined, signal: AbortSignal) =>
    (await request<{ words?: SungWord[] }>('/api/sung-words', { method: 'POST', body: { audioUrl, lyrics }, token, signal })).words,
};
