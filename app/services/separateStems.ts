// services/separateStems.ts
//
// The stems of a song, separated on the server (Demucs, routes/demucs.ts), and the name each one is shown under.
import type { TranslationKey } from '../i18n/translations';

export interface SeparateResponse {
  success: boolean;
  model?: string;
  elapsedSeconds?: number;
  /** Where each stem can be read. The server removes them after half an hour. */
  stems?: Record<string, string>;
  error?: string;
}

const STEM_LABELS: Record<string, TranslationKey> = {
  drums: 'trackDrums', bass: 'trackBass', other: 'stemOther', vocals: 'trackVocals', guitar: 'trackGuitar', piano: 'stemPiano',
};
export const stemLabel = (name: string, t: (key: TranslationKey) => string): string =>
  (STEM_LABELS[name] ? t(STEM_LABELS[name]) : name);

/** `count`: the stems wanted, or 'voice' for the vocals alone, by the model tuned for them (faster and cleaner).
 *  Throws the server's reason, or `failed` when it gave none. */
export async function separateStems(audioUrl: string, count: 4 | 6 | 'voice', failed: string): Promise<SeparateResponse> {
  // The song comes from the Studio's own address, not from a file of the user: read here, then sent as the route expects.
  const audio = await fetch(audioUrl).then((r) => r.blob());
  const form = new FormData();
  form.append('audio', audio, 'input.audio');
  form.append('stems', String(count));
  const response = await fetch('/api/demucs/separate', { method: 'POST', body: form });
  const data: SeparateResponse = await response.json().catch(() => ({ success: false }));
  if (!response.ok || !data.success) throw new Error(data.error || failed);
  return data;
}
