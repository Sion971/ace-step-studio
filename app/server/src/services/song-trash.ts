// services/song-trash.ts
//
// The bin: songs and imported audio (reference_tracks, "upload_<id>" for the page). What is deleted keeps its row (deleted_at), its files,
// its playlists and its hearts for TRASH_DAYS days: what lists it reads the library_* views (db/migrate.ts), which leave it out. Its files
// go when it leaves the bin for good.
import { stat } from 'fs/promises';
import path from 'path';
import { config } from '../config/index.js';
import { pool } from '../db/pool.js';
import { audioKeyFromUrl } from './song-fields.js';
import { getStorageProvider } from './storage/factory.js';

export const TRASH_DAYS = 30;

interface TrashedRow { id: string; audio_url: string | null; cover_url: string | null }
export interface TrashedSong extends TrashedRow { title: string; duration: number | null; deleted_at: string; days_left: number; bytes: number }

const UPLOAD = 'upload_';
const marks = (ids: string[]) => ids.map(() => '?').join(', ');

export async function trashSong(id: string): Promise<void> {
  await pool.query("UPDATE songs SET deleted_at = datetime('now') WHERE id = ?", [id]);
}

export async function trashImport(id: string): Promise<void> {
  await pool.query("UPDATE reference_tracks SET deleted_at = datetime('now') WHERE id = ?", [id]);
}

/** Both kinds as one list; `where` holds for each. */
async function inBin(where: string, params: unknown[]): Promise<(Omit<TrashedSong, 'days_left' | 'bytes'> & { age: number })[]> {
  const storage = getStorageProvider();
  const age = "deleted_at, julianday('now') - julianday(deleted_at) AS age";
  const songs = await pool.query(`SELECT id, title, audio_url, cover_url, duration, ${age} FROM songs WHERE deleted_at IS NOT NULL AND ${where}`, params);
  const imports = await pool.query(`SELECT id, filename, storage_key, cover_key, duration, ${age} FROM reference_tracks WHERE deleted_at IS NOT NULL AND ${where}`, params);
  return [...songs.rows, ...imports.rows.map(({ id, filename, storage_key, cover_key, ...rest }) => ({
    ...rest, id: `${UPLOAD}${id}`, title: filename.replace(/\.[^/.]+$/, ''), audio_url: storage.getPublicUrl(storage_key), cover_url: cover_key ? storage.getPublicUrl(cover_key) : null,
  }))];
}

/** The files kept in the audio folder: the sound and the cover (a cover can also be drawn, or come from elsewhere). */
const filesOf = (song: TrashedRow): string[] => [song.audio_url, song.cover_url].map((url) => audioKeyFromUrl(url)).filter((key): key is string => key !== null);

const sizeOf = async (key: string): Promise<number> => (await stat(path.join(config.storage.audioDir, key)).catch(() => null))?.size ?? 0;

/** Last deleted first. */
export async function trashedSongs(userId: string): Promise<TrashedSong[]> {
  const rows = (await inBin('user_id = ?', [userId])).sort((a, b) => a.age - b.age || a.title.localeCompare(b.title));
  return Promise.all(rows.map(async ({ age, ...song }) => ({
    ...song, days_left: Math.max(0, Math.ceil(TRASH_DAYS - age)), bytes: (await Promise.all(filesOf(song).map(sizeOf))).reduce((a, b) => a + b, 0),
  })));
}

/** Returns how many came back: those of this user that were in the bin. */
export async function restoreSongs(userId: string, ids: string[]): Promise<number> {
  const back = async (table: string, some: string[]) => (some.length === 0 ? 0
    : (await pool.query(`UPDATE ${table} SET deleted_at = NULL WHERE user_id = ? AND deleted_at IS NOT NULL AND id IN (${marks(some)})`, [userId, ...some])).rowCount);
  const isImport = (id: string) => id.startsWith(UPLOAD);
  return await back('songs', ids.filter((id) => !isImport(id))) + await back('reference_tracks', ids.filter(isImport).map((id) => id.slice(UPLOAD.length)));
}

/** Does something else than `id` still use this file, in the library or in the bin? */
async function isUsed(id: string, url: string, key: string): Promise<boolean> {
  const songs = await pool.query('SELECT 1 FROM songs WHERE id != ? AND (audio_url = ? OR cover_url = ?) LIMIT 1', [id, url, url]);
  const imports = await pool.query(`SELECT 1 FROM reference_tracks WHERE '${UPLOAD}' || id != ? AND (storage_key = ? OR cover_key = ?) LIMIT 1`, [id, key, key]);
  return songs.rows.length + imports.rows.length > 0;
}

/** For good. A song whose file cannot be removed (in use, on Windows) stays in the bin: it is tried again another day. */
async function remove(songs: TrashedRow[]): Promise<{ removed: number; failed: number }> {
  const storage = getStorageProvider();
  let removed = 0;
  for (const song of songs) {
    try {
      for (const url of [song.audio_url, song.cover_url]) {
        const key = audioKeyFromUrl(url);
        if (url && key && !(await isUsed(song.id, url, key))) await storage.delete(key);
      }
      if (song.id.startsWith(UPLOAD)) await pool.query('DELETE FROM reference_tracks WHERE id = ?', [song.id.slice(UPLOAD.length)]);
      else await pool.query('DELETE FROM songs WHERE id = ?', [song.id]);
      removed += 1;
    } catch (error) {
      console.error(`[Trash] could not remove the song ${song.id}:`, error);
    }
  }
  return { removed, failed: songs.length - removed };
}

/** `ids`: these ones only, or the whole bin. */
export async function emptyTrash(userId: string, ids?: string[]): Promise<{ removed: number; failed: number }> {
  return remove((await inBin('user_id = ?', [userId])).filter(({ id }) => !ids || ids.includes(id)));
}

/** At the start and every night (index.ts). */
export async function removeOldTrash(): Promise<number> {
  const { removed } = await remove(await inBin(`deleted_at < datetime('now', '-${TRASH_DAYS} days')`, []));
  if (removed > 0) console.log(`[Trash] ${removed} song${removed === 1 ? '' : 's'} deleted more than ${TRASH_DAYS} days ago, removed for good`);
  return removed;
}
