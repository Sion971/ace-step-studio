// services/finished-songs.ts
//
// The end of a generation: its songs go into the library, its row says how it ended, its cover is started. The server does it as
// soon as the engine is done (the queue calls `finishSong`), with or without a page open. It used to be done by the status request
// of the page: a song finished with the page closed was never kept.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/index.js';
import { pool } from '../db/pool.js';
import { generateUUID } from '../db/sqlite.js';
import { cleanupJob, downloadAudioToBuffer, getJobStatus, type GenerationResult } from './acestep.js';
import { getAudioDuration } from './audio-duration.js';
import { consumeCoverState, getCoverState, startCoverGen, type CoverGate, type CoverReady } from './cover-jobs.js';
import { fetchCoverImage, tagMp3Buffer, updateMp3Cover } from './id3-tagger.js';
import { loaded, type LoadedModels } from './loaded-models.js';
import { localAudioFile, removeEngineCopy } from './local-audio.js';
import { paramsWithSeed } from './seed-info.js';
import { getStorageProvider } from './storage/factory.js';
import { fileSongsInWorkspace } from './workspace-file.js';

const UNFINISHED = "('pending', 'queued', 'running')";
const LOST = 'The Studio was stopped before this song was finished.';

// Auto-generate a song title from lyrics or style when none is provided
export function autoTitle(params: { title?: string; lyrics?: string; instrumental?: boolean; style?: string; songDescription?: string }): string {
  if (params.title?.trim()) return params.title.trim();

  // Trim to max 2 phrases, cut at sentence end, max 50 chars
  function trimTitle(raw: string): string {
    // Strip parentheses wrappers like (Вою, спасу)
    let t = raw.replace(/^\((.+)\)$/, '$1').trim();
    // Cut at first sentence boundary (. ! ?) if present
    const sentenceEnd = t.search(/[.!?]\s/);
    if (sentenceEnd > 0 && sentenceEnd < 50) {
      t = t.slice(0, sentenceEnd + 1).trim();
    }
    // Cut at second comma
    const parts = t.split(',');
    if (parts.length > 2) {
      t = parts.slice(0, 2).join(',').trim();
    }
    // Cut at 50 chars on word boundary
    if (t.length > 50) {
      t = t.slice(0, 50).replace(/\s+\S*$/, '').trimEnd() + '…';
    }
    return t;
  }

  // Try first meaningful lyric line from chorus, then fallback to any section
  if (!params.instrumental && params.lyrics) {
    const lines = params.lyrics.split('\n');

    // Look for first text line after [Chorus] / [Припев] / [Hook]
    let inChorus = false;
    for (const line of lines) {
      const t = line.trim();
      if (/^\[(chorus|припев|hook)/i.test(t)) {
        inChorus = true;
        continue;
      }
      if (inChorus && t && !/^\[.*\]$/.test(t)) {
        return trimTitle(t);
      }
      if (inChorus && /^\[/.test(t)) {
        inChorus = false;
      }
    }

    // Fallback: first meaningful line from any section
    for (const line of lines) {
      const t = line.trim();
      if (t && !/^\[.*\]$/.test(t)) {
        return trimTitle(t);
      }
    }
  }

  // Fall back to style or description — max 2 phrases
  const source = params.style || params.songDescription || '';
  if (source) {
    return trimTitle(source);
  }

  return 'Untitled';
}

/**
 * Lets the AI cover use the GPU only when no audio generation is queued or running: the cover model shares the card with
 * the audio engine. Polls the job table; gives up (the default gradient stays) after half an hour.
 */
function makeCoverGate(jobId: string): CoverGate {
  return async () => {
    const deadline = Date.now() + 30 * 60_000;
    while (Date.now() < deadline) {
      const r = await pool.query(
        `SELECT COUNT(*) AS c FROM generation_jobs WHERE status IN ('pending', 'queued', 'running') AND id != ?`,
        [jobId],
      );
      if (Number(r.rows?.[0]?.c ?? 0) === 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    return false;
  };
}

interface JobRow { id: string; user_id: string; username: string | null; status: string; error: string | null; acestep_task_id: string | null; params: any }

const readJob = async (jobId: string): Promise<JobRow | undefined> => {
  const found = await pool.query(
    `SELECT j.id, j.user_id, j.status, j.error, j.acestep_task_id, j.params, u.username
     FROM generation_jobs j LEFT JOIN users u ON u.id = j.user_id WHERE j.id = ?`, [jobId]);
  const row = found.rows[0];
  return row && { ...row, params: (typeof row.params === 'string' ? JSON.parse(row.params) : row.params) ?? {} };
};

const underWay = new Map<string, Promise<void>>();

/** True while a finished song is being put into the library: the Studio must not stop then. */
export const songsBeingSaved = (): boolean => underWay.size > 0;

/** Ends the job `jobId` (the row) made as `taskId` (the queue). Asked twice at once, by the queue and by a page, it is done once. */
export function finishSong(jobId: string, taskId: string): Promise<void> {
  const already = underWay.get(jobId);
  if (already) return already;
  const models = { ...loaded }; // the next song of the queue may change them
  const run = end(jobId, taskId, models).finally(() => underWay.delete(jobId));
  underWay.set(jobId, run);
  return run;
}

async function end(jobId: string, taskId: string, models: LoadedModels): Promise<void> {
  const live = await getJobStatus(taskId);
  if (live.status === 'queued' || live.status === 'running') return;
  const job = await readJob(jobId);
  if (!job) return;
  const isStillWanted = ['pending', 'queued', 'running'].includes(job.status);
  if (live.status === 'succeeded' && live.result) {
    if (isStillWanted) await keepSongs(job, live.result, models);
    // Stopped by the user as the engine ended: nothing is kept.
    else for (const url of live.result.audioUrls) await removeEngineCopy(url, config.storage.audioDir);
  } else {
    consumeCoverState(jobId); // no song to put a cover on
    if (isStillWanted) await markFailed(jobId, live.error || 'Generation failed');
  }
  cleanupJob(taskId);
}

const markFailed = (jobId: string, error: string) => pool.query(
  `UPDATE generation_jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ? AND status IN ${UNFINISHED}`,
  [error, jobId]);

/** Puts every audio of the result into the library, then marks the job as done. */
async function keepSongs(job: JobRow, result: GenerationResult, models: LoadedModels): Promise<void> {
  const { params } = job;
  const audioUrls = result.audioUrls.filter((url) => /\.(mp3|flac|wav)$/i.test(url));
  const stored: string[] = [];
  const songIds: string[] = [];
  for (let i = 0; i < audioUrls.length; i++) {
    // Lego / Complete with a mix: first the new track alone (stemCount of them), then the mixes.
    const stemCount = result.stemCount ?? 0;
    const hasMix = stemCount > 0 && audioUrls.length > stemCount;
    const suffix = hasMix
      ? ` (${i < stemCount ? 'stem' : 'mix'}${stemCount > 1 ? ` v${(i % stemCount) + 1}` : ''})`
      : (audioUrls.length > 1 ? ` (v${i + 1})` : '');
    const songId = generateUUID();
    const title = autoTitle(params) + suffix;
    // A file that cannot be stored under the user's folder stays where the engine's copy is, and the song points to it.
    let audioUrl = audioUrls[i];
    try {
      audioUrl = await storeAudio(job, result, audioUrls[i], songId, title);
    } catch (error) {
      console.error(`Failed to store audio ${i + 1}:`, error);
    }
    await pool.query(
      `INSERT INTO songs (id, user_id, title, lyrics, style, caption, audio_url,
                          duration, bpm, key_scale, time_signature, tags, is_public, generation_params,
                          dit_model, lm_model, lm_backend, generation_time, lrc_content, openrouter_model, cover_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, NULL, datetime('now'), datetime('now'))`,
      [
        songId,
        job.user_id,
        title,
        params.instrumental ? '[Instrumental]' : params.lyrics,
        params.style,
        params.style,
        audioUrl,
        result.duration > 0 ? result.duration : (params.duration > 0 ? params.duration : 0),
        result.bpm || params.bpm,
        result.keyScale || params.keyScale,
        result.timeSignature || params.timeSignature,
        JSON.stringify([]),
        JSON.stringify(paramsWithSeed(params, result.seeds, i)),
        models.dit || params.ditModel || null,
        models.lm || params.lmModel || null,
        models.lmBackend || params.lmBackend || null,
        result.generationTime || null,
        result.lrcData?.[i] || null,
        params.openrouterModel || null,
      ],
    );
    stored.push(audioUrl);
    songIds.push(songId);
    // The engine's temporary copy is never read again once the song is stored under the user's folder.
    if (audioUrl !== audioUrls[i]) await removeEngineCopy(audioUrls[i], config.storage.audioDir);
  }

  // Made while a workspace was open: the songs go into it, not into "My workspace".
  if (params.workspaceId && songIds.length) {
    try {
      await fileSongsInWorkspace(job.user_id, params.workspaceId, songIds);
    } catch (error) {
      console.warn('[Generate] songs not filed in their workspace:', error);
    }
  }

  // Before the row says "done": the page asks for the cover from then on. Not waited for: it can take minutes.
  if (songIds.length && params.cover?.ai) startCover(job, songIds);

  await pool.query(
    `UPDATE generation_jobs SET status = 'succeeded', error = NULL, result = ?, updated_at = datetime('now') WHERE id = ?`,
    [JSON.stringify({ ...result, audioUrls: stored }), job.id]);
}

/** Copies the audio under the user's folder; an MP3 gets its tags, with the default cover (the AI cover replaces it later). */
async function storeAudio(job: JobRow, result: GenerationResult, engineUrl: string, songId: string, title: string): Promise<string> {
  const { params } = job;
  let { buffer } = await downloadAudioToBuffer(engineUrl);
  const ext = engineUrl.includes('.flac') ? '.flac' : '.mp3';
  if (ext === '.mp3') {
    try {
      const cover = await fetchCoverImage(songId);
      buffer = tagMp3Buffer(buffer, {
        title,
        artist: job.username || 'ACE-Step Studio',
        genre: params.style?.split(',')[0]?.trim(),
        lyrics: params.instrumental ? undefined : params.lyrics,
        bpm: result.bpm || params.bpm,
        coverBuffer: cover?.buffer,
        coverMimeType: cover?.mimeType,
      });
    } catch (error) {
      console.warn('ID3 tagging failed, saving without tags:', error);
    }
  }
  const storage = getStorageProvider();
  const key = `${job.user_id}/${songId}${ext}`;
  await storage.upload(key, buffer, `audio/${ext.slice(1)}`);
  return storage.getPublicUrl(key);
}

/** Makes the AI cover in the background, puts it on the songs, then forgets the entry (the page waits for that, see isCoverPending). */
function startCover(job: JobRow, songIds: string[]): void {
  const { cover } = job.params;
  const entry = getCoverState(job.id)
    ?? startCoverGen(job.id, { prompt: cover.prompt ?? '', seedMode: cover.seedMode ?? 'song' }, makeCoverGate(job.id));
  const ready = entry.state === 'pending' ? entry.promise : Promise.resolve(entry);
  void ready
    .then((made) => (made.state === 'ready' ? attachCover(job.user_id, songIds, made) : undefined))
    .catch((error) => console.warn(`[cover] background attach failed for job ${job.id}:`, error))
    .finally(() => consumeCoverState(job.id));
}

async function attachCover(userId: string, songIds: string[], cover: CoverReady): Promise<void> {
  const storage = getStorageProvider();
  const ext = cover.mimeType === 'image/png' ? '.png' : '.jpg';
  for (const id of songIds) {
    try {
      const key = `${userId}/covers/${id}${ext}`;
      await storage.upload(key, cover.buffer, cover.mimeType);
      // Only where there is none: a cover chosen by hand meanwhile must not be replaced.
      const updated = await pool.query(
        "UPDATE songs SET cover_url = ?, updated_at = datetime('now') WHERE id = ? AND cover_url IS NULL", [storage.getPublicUrl(key), id]);
      if (updated.rowCount > 0) await putCoverInMp3(id, cover);
    } catch (error) {
      console.warn(`[cover] attach failed for song ${id}:`, error);
    }
  }
}

/** The MP3 carries its cover too: without this a downloaded song would keep the default one. */
async function putCoverInMp3(songId: string, cover: CoverReady): Promise<void> {
  try {
    const storage = getStorageProvider();
    const url: string | null = (await pool.query('SELECT audio_url FROM songs WHERE id = ?', [songId])).rows[0]?.audio_url ?? null;
    if (!url?.startsWith('/audio/') || !url.toLowerCase().endsWith('.mp3') || typeof storage.read !== 'function') return;
    const key = url.replace('/audio/', '');
    await storage.upload(key, updateMp3Cover(await storage.read(key), cover.buffer, cover.mimeType), 'audio/mpeg');
  } catch (error) {
    console.warn(`[cover] ID3 re-embed failed for song ${songId}:`, error);
  }
}

/**
 * At the start of the server nothing is being made: the rows that say otherwise are from a Studio that was stopped. When the audio
 * is there (the song was finished, only not kept), it goes into the library; the others are marked as failed. "Job not found" is
 * what the page showed for such a song before the server kept them itself. Returns the number of generations recovered.
 */
export async function recoverLeftSongs(): Promise<number> {
  const rows = (await pool.query(
    `SELECT id, acestep_task_id FROM generation_jobs WHERE status IN ${UNFINISHED} OR (status = 'failed' AND error = 'Job not found')`)).rows;
  if (!rows.length) return 0;
  const files = await readdir(config.storage.audioDir).catch(() => [] as string[]);
  let recovered = 0;
  for (const { id, acestep_task_id: task } of rows) {
    try {
      const result = task ? leftResult(files.filter((f) => f.startsWith(`${task}_`))) : null;
      const job = result && await readJob(id);
      if (!result || !job) {
        await markFailed(id, LOST);
        continue;
      }
      job.params.cover = undefined; // the card is for the engine that starts
      await keepSongs(job, result, { dit: job.params.ditModel ?? '', lm: job.params.lmModel ?? '', lmBackend: job.params.lmBackend ?? '' });
      recovered += 1;
    } catch (error) {
      console.warn(`[Generate] a song left by the last run could not be kept (${id}):`, error);
    }
  }
  if (recovered) console.log(`[Generate] ${recovered} finished generation(s) of an earlier run put into the library`);
  return recovered;
}

/** The result of a generation, from the files it left (`<task>_0.flac`, `<task>_mix_0.flac`); null when none can be read. */
function leftResult(files: string[]): GenerationResult | null {
  const isMix = (f: string) => f.includes('_mix_');
  const seconds = (f: string) => {
    const file = localAudioFile(`/audio/${f}`, config.storage.audioDir);
    try { return file ? getAudioDuration(file) : 0; } catch { return 0; }
  };
  const whole = files.filter((f) => /\.(mp3|flac|wav)$/i.test(path.basename(f)) && seconds(f) > 0).sort();
  const tracks = whole.filter((f) => !isMix(f));
  if (!tracks.length) return null;
  const mixes = whole.filter(isMix);
  return {
    audioUrls: [...tracks, ...mixes].map((f) => `/audio/${f}`),
    stemCount: mixes.length ? tracks.length : undefined,
    duration: seconds(tracks[0]),
    status: 'succeeded',
  };
}
