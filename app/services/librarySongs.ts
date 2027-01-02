// services/librarySongs.ts
//
// The songs the library shows: one's own, and those liked from others. After each song made, the list was read again without the latter,
// which left it until the page was reloaded.
import type { Song } from '../types';
import { songsApi } from './api';
import { toSong } from './songMapper';

export interface LibrarySongs { songs: Song[]; mine: Song[]; /** Null when they could not be read. */ liked: Song[] | null }

export async function librarySongs(token: string): Promise<LibrarySongs> {
  const [own, hearts] = await Promise.all([songsApi.getMySongs(token), songsApi.getLikedSongs(token).catch(() => null)]);
  const mine: Song[] = own.songs.map(toSong);
  const liked: Song[] | null = hearts && hearts.songs.map(toSong);
  // One's own last: they have all their fields (timed lyrics, tempo...).
  return { songs: [...new Map([...(liked ?? []), ...mine].map((s) => [s.id, s])).values()], mine, liked };
}
