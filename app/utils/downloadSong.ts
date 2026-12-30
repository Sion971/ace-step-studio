import { fileOf } from '../services/audioApi';
import { failureKey } from '../services/request';

// Saves a song's audio under its title. The file keeps the extension of the audio (a FLAC song, an imported WAV);
// an error answer is not saved as if it were the song.
export async function downloadSongAudio(song: { title?: string; audioUrl?: string }): Promise<void> {
  if (!song.audioUrl) return;
  const blob = await fileOf(song.audioUrl);
  const path = song.audioUrl.split(/[?#]/)[0];
  const ext = (/\.([a-z0-9]{2,5})$/i.exec(path)?.[1] ?? 'mp3').toLowerCase();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${song.title || 'song'}.${ext}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const DOWNLOAD_FAILED_EVENT = 'ace-step:download-failed';

/** For a button: the same, and a failure is told to the app, which says it (components/useDownloadFailures.ts). */
export async function saveSongAudio(song: { title?: string; audioUrl?: string }): Promise<void> {
  try {
    await downloadSongAudio(song);
  } catch (error) {
    console.error('Download failed:', error);
    window.dispatchEvent(new CustomEvent(DOWNLOAD_FAILED_EVENT, { detail: failureKey(error) ?? 'downloadFailed' }));
  }
}
