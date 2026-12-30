// services/trashApi.ts: the bin (routes/trash.ts). A song goes there by songsApi.deleteSong, imported audio by importsApi.remove; its id is "upload_<id>"; a project of the
// editor by studioApi, "project_<id>"; a LoRA by generateApi.deleteLora, "lora_<id>".
import { request } from './request';

export interface TrashedSong {
  id: string;
  title: string;
  cover_url: string | null;
  audio_url: string | null;
  duration: number | null;
  days_left: number;
  bytes: number;
}
export interface Trash { songs: TrashedSong[]; bytes: number; days: number }

export const trashApi = {
  list: (token: string) => request<Trash>('/api/trash', { token }),
  restore: (ids: string[], token: string) => request<{ restored: number; failed: number }>('/api/trash/restore', { method: 'POST', body: { ids }, token }),
  /** For good: these songs, or the whole bin. */
  empty: (token: string, ids?: string[]) => request<{ removed: number; failed: number }>('/api/trash/empty', { method: 'POST', body: { ids }, token }),
};
