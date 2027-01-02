// services/uploadSong.ts
//
// An imported audio shown as a song (list, player, details panel). When it has been analyzed, the analysis fills what the details show.
import type { Song } from '../types';
import type { AudioAnalysis } from './audioAnalysis';
import { timeSignatureValue } from './audioAnalysis';

export interface UploadTrackLike {
  id: string;
  filename: string;
  audio_url: string;
  /** The picture embedded in the file, or one set from the cover window ('' when none). */
  cover_url?: string | null;
  duration?: number | null;
  analysis?: AudioAnalysis | null;
}

/** An import is shown as a song, and is none for the server: no page, no heart, no link, no plays. */
export const isImport = (id?: string): boolean => Boolean(id?.startsWith('upload_'));

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function uploadToSong(track: UploadTrackLike, createdAt: Date = new Date()): Song {
  const a = track.analysis && track.analysis.available ? track.analysis : null;
  const seconds = track.duration || (a?.duration ? Math.round(a.duration) : 0);
  return {
    id: `upload_${track.id}`,
    title: track.filename.replace(/\.[^/.]+$/, ''),
    lyrics: a?.lyrics || '',
    style: a?.caption || 'Upload',
    coverUrl: track.cover_url || '',
    duration: seconds ? mmss(seconds) : '--:--',
    createdAt,
    tags: [],
    audioUrl: track.audio_url,
    // Whisper's timed lyrics, so that the Video Studio and the player show them (an import has no LRC from the engine).
    lrcContent: a?.lrc || undefined,
    isPublic: false,
    bpm: a?.bpm || undefined,
    keyScale: a?.keyScale || undefined,
    timeSignature: a ? timeSignatureValue(a.timeSignature) || undefined : undefined,
  };
}
