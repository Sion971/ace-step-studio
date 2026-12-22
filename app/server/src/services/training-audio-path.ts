// services/training-audio-path.ts
//
// What GET /api/training/audio may serve: an audio file (by its extension) inside the engine folder, the Studio's temp/
// folder (Gradio uploads) or its output/ folder. The folders alone let it serve anything they hold, the engine's .env,
// the weights or the scripts included. Outside them: the song of a dataset's sample, once shown.
import path from 'node:path';
import { isInsideAny } from './local-audio.js';

export const TRAINING_AUDIO_MIME: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
};

export function trainingAudioRoots(aceStepDir: string): string[] {
  const studioRoot = path.resolve(aceStepDir, '..');
  return [path.resolve(aceStepDir), path.join(studioRoot, 'temp'), path.join(studioRoot, 'output')];
}

// The songs of the samples the engine showed: a dataset may name songs of any folder of the disk (the engine page served a
// copy of them from temp/).
const previewSongs = new Set<string>();

/** Lets the song of a sample shown in the Train tab be played. */
export function allowPreviewSong(file: string): void {
  previewSongs.add(path.resolve(file));
}

export function isServableTrainingAudio(file: string, roots: string[]): boolean {
  const ext = path.extname(file).toLowerCase();
  return Object.prototype.hasOwnProperty.call(TRAINING_AUDIO_MIME, ext) && (previewSongs.has(path.resolve(file)) || isInsideAny(file, roots));
}
