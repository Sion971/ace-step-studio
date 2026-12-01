// services/songMapper.ts
//
// The one conversion from a song as the server sends it (the columns of db/song-columns.ts, snake_case) to the app's Song
// (types.ts, camelCase). Every list, page and panel that receives songs goes through here: there used to be one hand-written
// conversion per place (App.tsx alone had four), each with its own subset of fields, and a field added to one was lost by the
// others. A new song field is added here once.
//
// It also accepts an object already in camelCase (made by the app, or by api.ts's transformSongs), so it can be applied twice.

import type { Song } from '../types';
import { getAudioUrl, getCoverUrl } from './api';
import { parseServerDate } from '../utils/serverDate';

/** "m:ss" from seconds; "0:00" when there is no usable length. A string already formatted ("3:07") is kept. */
export function formatSongDuration(value: unknown): string {
  if (typeof value === 'string' && value.includes(':')) return value;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}` : '0:00';
}

function parseParams(value: unknown): any {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function toSong(s: any): Song {
  const pick = (snake: string, camel: string) => (s[snake] ?? s[camel]);
  return {
    id: s.id,
    userId: pick('user_id', 'userId'),
    title: s.title,
    lyrics: s.lyrics ?? '',
    style: s.style ?? '',
    coverUrl: pick('cover_url', 'coverUrl') || getCoverUrl(s.id),
    audioUrl: getAudioUrl(pick('audio_url', 'audioUrl'), s.id),
    duration: formatSongDuration(s.duration),
    bpm: Number(s.bpm) || 0,
    keyScale: pick('key_scale', 'keyScale') || '',
    timeSignature: pick('time_signature', 'timeSignature') || '',
    tags: s.tags || [],
    isPublic: Boolean(pick('is_public', 'isPublic')),
    likeCount: pick('like_count', 'likeCount') || 0,
    viewCount: pick('view_count', 'viewCount') || 0,
    createdAt: parseServerDate(pick('created_at', 'createdAt')),
    generationParams: parseParams(pick('generation_params', 'generationParams')),
    ditModel: pick('dit_model', 'ditModel'),
    lmModel: pick('lm_model', 'lmModel'),
    lmBackend: pick('lm_backend', 'lmBackend'),
    generationTime: pick('generation_time', 'generationTime'),
    lrcContent: pick('lrc_content', 'lrcContent'),
    openrouterModel: pick('openrouter_model', 'openrouterModel'),
    creator: s.creator,
    creator_avatar: s.creator_avatar ?? s.creatorAvatar,
  };
}
