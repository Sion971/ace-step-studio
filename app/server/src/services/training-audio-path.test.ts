// @vitest-environment node
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { trainingAudioRoots, isServableTrainingAudio } from './training-audio-path.js';

const ACE = path.resolve('/srv/studio/ACE-Step-1.5');
const roots = trainingAudioRoots(ACE);

describe('isServableTrainingAudio', () => {
  it('serves the audio of a dataset, of Gradio uploads and of the outputs', () => {
    for (const f of ['/srv/studio/ACE-Step-1.5/datasets/uploads/a.wav', '/srv/studio/temp/gradio/x/b.MP3', '/srv/studio/output/c.flac', '/srv/studio/ACE-Step-1.5/gradio_outputs/d.ogg'])
      expect(isServableTrainingAudio(f, roots), f).toBe(true);
  });
  it('refuses what is not audio, even inside the Studio (.env, database, weights, scripts)', () => {
    for (const f of ['/srv/studio/ACE-Step-1.5/.env', '/srv/studio/ACE-Step-1.5/checkpoints/m/model.safetensors', '/srv/studio/temp/gradio/x.html', '/srv/studio/ACE-Step-1.5/acestep/x.py'])
      expect(isServableTrainingAudio(f, roots), f).toBe(false);
  });
  it('refuses audio outside the Studio folders', () => {
    for (const f of ['/home/u/song.wav', '/srv/studio/ACE-Step-1.5/../../etc/x.wav', '/srv/studio-other/a.wav'])
      expect(isServableTrainingAudio(f, roots), f).toBe(false);
  });
});
