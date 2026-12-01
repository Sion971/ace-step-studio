// services/training-audio-path.ts
//
// What GET /api/training/audio may serve: an audio file (by its extension) inside the engine folder, the Studio's temp/
// folder (Gradio uploads) or its output/ folder. The folders alone let it serve anything they hold, the engine's .env,
// the weights or the scripts included.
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

export function isServableTrainingAudio(file: string, roots: string[]): boolean {
  const ext = path.extname(file).toLowerCase();
  return Object.prototype.hasOwnProperty.call(TRAINING_AUDIO_MIME, ext) && isInsideAny(file, roots);
}
