// services/playlistSongs.ts
//
// Turns the rows of GET /api/playlists/:id into the app's Song.
//
// The server returns songs straight from the database (snake_case: cover_url, audio_url, like_count, created_at...), while
// the whole interface works with the camelCase Song of types.ts. This conversion used to live inside PlaylistDetail.tsx, typed
// against the database's own `Song` of services/api.ts (a different type with the same name), so TypeScript could not see when
// the result had the wrong shape. That is how a song without `createdAt` once reached the app and crashed it when going from a
// playlist to the Create view ("createdAt is undefined", see App.tsx). It is now a typed pure function, with tests.

import type { Song } from '../types';
import { toSong, formatSongDuration } from './songMapper';
/**
 * A song of a playlist: the app's Song, plus what only a playlist knows. `addedAt` is the date it was added;
 * `durationSeconds` is the length in seconds, kept for the playlist's own total because the app's `duration` is a formatted string.
 */
export type PlaylistSong = Song & { addedAt?: string; durationSeconds?: number };

// The app's `duration` ("m:ss"): see services/songMapper.ts.
export { formatSongDuration };

export function mapPlaylistSong(s: any): PlaylistSong {
  const seconds = Number(s.duration);
  return {
    ...toSong(s),
    durationSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    addedAt: s.added_at,
  };
}
