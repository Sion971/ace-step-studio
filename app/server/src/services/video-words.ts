// services/video-words.ts
//
// The words heard in a song, with their times, for the word-by-word karaoke of the Video Studio. In order:
//   1. an imported audio: the words its analysis kept (no Whisper run);
//   2. a song whose words were already heard, for a video or to time its lyrics: the file "<audio>.words.json" next to it;
//   3. otherwise Whisper hears the song once (about half a minute), and its words are kept in that file for the next videos.
// No words (Whisper not installed, a training running, nothing sung...): the karaoke splits each line evenly, as before.
import { readFile, writeFile } from 'fs/promises';
import path from 'path';
import { pool } from '../db/pool.js';
import { compactWords, expandWords } from './audio-analysis.js';
import type { TimedWord } from './lyrics-structure.js';
import { songVocalLanguage } from './song-fields.js';
import { hearSong, isWorthHearingAgain } from './song-words.js';
import { wordsCacheFile } from './words-file.js';
import { trainingRunner } from './training-runner.js';
import { whisperModel, type transcribeWordsWithWhisper, type WhisperWords } from './whisper.js';

export type WordSource = 'analysis' | 'cache' | 'whisper' | 'none';

export { wordsCacheFile };

/** "/audio/reference-tracks/u/1.mp3?t=2" gives "reference-tracks/u/1.mp3". */
export const storageKeyOf = (audioUrl: string): string => decodeURIComponent(audioUrl.split('?')[0]).replace(/^\/audio\//, '');

export async function findHeardWords(
  audioUrl: string,
  audioFile: string,
  /** `sameModel`: words heard by another Whisper model than the one in use are heard again. */
  opts: { whisper: boolean; sameModel?: boolean; signal?: AbortSignal; transcribe?: typeof transcribeWordsWithWhisper },
): Promise<{ words: TimedWord[]; source: WordSource; /** Whisper listened, and heard no word. */ isSilent?: boolean }> {
  // 1. An import analysed with Whisper.
  try {
    const track = await pool.query('SELECT analysis FROM reference_tracks WHERE storage_key = $1', [storageKeyOf(audioUrl)]);
    const raw = track.rows[0]?.analysis;
    const analysis = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(analysis?.words) && analysis.words.length) return { words: expandWords(analysis.words), source: 'analysis' };
  } catch { /* not an import, or no readable analysis */ }

  let language: string | null = null;
  let lyrics: string | null = null;
  try {
    const song = await pool.query('SELECT lyrics, generation_params FROM songs WHERE audio_url LIKE $1 LIMIT 1', [`%${storageKeyOf(audioUrl)}`]);
    language = songVocalLanguage(song.rows[0]?.generation_params);
    lyrics = typeof song.rows[0]?.lyrics === 'string' ? song.rows[0].lyrics : null;
  } catch { /* unknown song: Whisper finds the language */ }
  // Whisper may run, but not while a LoRA training uses the card.
  const mayListen = opts.whisper && !trainingRunner.isRunning();

  // 2. Heard before, for an earlier video; listened to again if almost none of the lyrics' words are there.
  let before: WhisperWords | undefined;
  try {
    const cached = JSON.parse(await readFile(wordsCacheFile(audioFile), 'utf8'));
    const isAsked = !opts.sameModel || cached?.model === whisperModel();
    if (isAsked && Array.isArray(cached?.words) && cached.words.length) {
      const words = expandWords(cached.words);
      if (!mayListen || cached.isFinal || !isWorthHearingAgain(lyrics, words)) return { words, source: 'cache' };
      before = { words, language: String(cached.language || '') };
    }
  } catch { /* first video of this song */ }

  // 3. Whisper, once.
  if (!mayListen) return { words: [], source: 'none' };
  try {
    const heard = await hearSong(await readFile(audioFile), path.basename(audioFile), { language, lyrics, signal: opts.signal, before, transcribe: opts.transcribe });
    if (!heard?.words.length) return { words: [], source: 'none', isSilent: !!heard };
    await writeFile(wordsCacheFile(audioFile), JSON.stringify({ language: heard.language, words: compactWords(heard.words), isFinal: heard.isFinal, model: whisperModel() }), 'utf8').catch(() => {});
    return { words: heard.words, source: 'whisper' };
  } catch (error) {
    console.warn('[Whisper] could not hear the words:', error instanceof Error ? error.message : error);
    return { words: [], source: 'none' };
  }
}
