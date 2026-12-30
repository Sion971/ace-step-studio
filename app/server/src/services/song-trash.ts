// services/song-trash.ts
//
// The bin of songs. A deleted song keeps its row (songs.deleted_at), its files, its playlists and its hearts for TRASH_DAYS days: what
// lists songs reads the library_songs view (db/migrate.ts), which leaves it out. Its files go when it leaves the bin for good.
import { stat } from 'fs/promises';
import path from 'path';
import { config } from '../config/index.js';
import { pool } from '../db/pool.js';
import { audioKeyFromUrl } from './song-fields.js';
import { getStorageProvider } from './storage/factory.js';

export const TRASH_DAYS = 30;

interface TrashedRow { id: string; audio_url: string | null; cover_url: string | null }
export interface TrashedSong extends TrashedRow { title: string; duration: number | null; deleted_at: string; days_left: number; bytes: number }

const marks = (ids: string[]) => ids.map(() => '?').join(', ');

export async function trashSong(id: string): Promise<void> {
  await pool.query("UPDATE songs SET deleted_at = datetime('now') WHERE id = ?", [id]);
}

/** The files of a song kept in the audio folder: its sound and its cover (a cover can also be drawn, or come from elsewhere). */
const filesOf = (song: TrashedRow): string[] => [song.audio_url, song.cover_url].map((url) => audioKeyFromUrl(url)).filter((key): key is string => key !== null);

const sizeOf = async (key: string): Promise<number> => (await stat(path.join(config.storage.audioDir, key)).catch(() => null))?.size ?? 0;

/** Last deleted first. */
export async function trashedSongs(userId: string): Promise<TrashedSong[]> {
  const { rows } = await pool.query(
    `SELECT id, title, audio_url, cover_url, duration, deleted_at, julianday('now') - julianday(deleted_at) AS age
     FROM songs WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, title`, [userId]);
  return Promise.all(rows.map(async ({ age, ...song }) => ({
    ...song, days_left: Math.max(0, Math.ceil(TRASH_DAYS - age)), bytes: (await Promise.all(filesOf(song).map(sizeOf))).reduce((a, b) => a + b, 0),
  })));
}

/** Returns how many came back: those of this user that were in the bin. */
export async function restoreSongs(userId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  return (await pool.query(`UPDATE songs SET deleted_at = NULL WHERE user_id = ? AND deleted_at IS NOT NULL AND id IN (${marks(ids)})`, [userId, ...ids])).rowCount;
}

/** For good. A song whose file cannot be removed (in use, on Windows) stays in the bin: it is tried again another day. */
async function remove(songs: TrashedRow[]): Promise<{ removed: number; failed: number }> {
  const storage = getStorageProvider();
  let removed = 0;
  for (const song of songs) {
    try {
      for (const url of [song.audio_url, song.cover_url]) {
        const key = audioKeyFromUrl(url);
        if (!key) continue;
        const used = await pool.query('SELECT 1 FROM songs WHERE id != ? AND (audio_url = ? OR cover_url = ?) LIMIT 1', [song.id, url, url]);
        if (used.rows.length === 0) await storage.delete(key);
      }
      await pool.query('DELETE FROM songs WHERE id = ?', [song.id]);
      removed += 1;
    } catch (error) {
      console.error(`[Trash] could not remove the song ${song.id}:`, error);
    }
  }
  return { removed, failed: songs.length - removed };
}

/** `ids`: these ones only, or the whole bin. */
export async function emptyTrash(userId: string, ids?: string[]): Promise<{ removed: number; failed: number }> {
  if (ids?.length === 0) return { removed: 0, failed: 0 };
  const { rows } = await pool.query(
    `SELECT id, audio_url, cover_url FROM songs WHERE user_id = ? AND deleted_at IS NOT NULL${ids ? ` AND id IN (${marks(ids)})` : ''}`, [userId, ...(ids ?? [])]);
  return remove(rows);
}

/** At the start and every night (index.ts). */
export async function removeOldTrash(): Promise<number> {
  const { rows } = await pool.query(`SELECT id, audio_url, cover_url FROM songs WHERE deleted_at < datetime('now', '-${TRASH_DAYS} days')`);
  const { removed } = await remove(rows);
  if (removed > 0) console.log(`[Trash] ${removed} song${removed === 1 ? '' : 's'} deleted more than ${TRASH_DAYS} days ago, removed for good`);
  return removed;
}
