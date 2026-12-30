// services/importsApi.ts: the audio files imported by the user (routes/referenceTrack.ts).
import type { AudioAnalysis } from './audioAnalysis';
import { request, RequestError } from './request';

export interface ImportedTrack {
  id: string;
  filename: string;
  storage_key: string;
  duration: number | null;
  file_size_bytes: number | null;
  tags: string[] | null;
  created_at: string;
  audio_url: string;
  cover_url?: string | null;
  analysis?: AudioAnalysis | null;
}

/** A copy the server makes of an audio, as a new import. */
export type CopyKind = 'reverse' | 'speed' | 'crop';
export interface CopyRequest { audioUrl: string; filename: string; factor?: number; keepPitch?: boolean; start?: number; end?: number }

const ROUTE = '/api/reference-tracks';

async function made<T extends { track?: ImportedTrack }>(answer: Promise<T>): Promise<T & { track: ImportedTrack }> {
  const data = await answer.catch((error: unknown) => {
    throw error instanceof RequestError && error.details ? new Error(error.details) : error; // the cause: a full disk, an unreadable file
  });
  if (!data.track?.id) throw new Error('The server did not give the import back.');
  return data as T & { track: ImportedTrack };
}

export const importsApi = {
  list: async (token: string): Promise<ImportedTrack[]> => (await request<{ tracks?: ImportedTrack[] }>(ROUTE, { token })).tracks ?? [],

  upload(file: File, token: string): Promise<{ track: ImportedTrack; whisper_available?: boolean }> {
    const form = new FormData();
    form.append('audio', file);
    return made(request<{ track?: ImportedTrack; whisper_available?: boolean }>(ROUTE, { method: 'POST', body: form, token }));
  },

  copy: async (kind: CopyKind, body: CopyRequest, token: string): Promise<ImportedTrack> =>
    (await made(request<{ track?: ImportedTrack }>(`${ROUTE}/${kind}`, { method: 'POST', body, token }))).track,

  /** The words Whisper hears; '' when it hears none. */
  transcribe: async (id: string, token: string, signal?: AbortSignal): Promise<string> =>
    (await request<{ lyrics?: string }>(`${ROUTE}/${id}/transcribe`, { method: 'POST', token, signal })).lyrics ?? '',

  keepDuration: (id: string, duration: number, token: string) => request(`${ROUTE}/${id}`, { method: 'PATCH', body: { duration }, token }),

  /** Deleted already (from another tab) is deleted. */
  remove: (id: string, token: string) => request(`${ROUTE}/${id}`, { method: 'DELETE', token })
    .catch((error: unknown) => { if (!(error instanceof RequestError && error.status === 404)) throw error; }),
};
