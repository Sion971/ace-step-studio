import { describe, expect, it } from 'vitest';
import { AUDIO_MODE_MAP, audioModeDefaults, keepsCreateFields, needsSource } from './audioModes';

describe('the Melody audio mode', () => {
  it('is a cover of a source', () => {
    expect(AUDIO_MODE_MAP.melody).toMatchObject({ taskType: 'cover', field: 'source', available: true });
  });

  it('starts at the settings that keep the lyrics', () => {
    // Listening test, December 2026: a merge model sings every line at 5 %, a turbo model at 15 %, both with fidelity 0.
    expect(audioModeDefaults('melody', 'acestep-v15-xl-merge-sft-turbo')).toEqual({ strength: 0.05, noise: 0 });
    expect(audioModeDefaults('melody', 'acestep-v15-xl-turbo-bf16')).toEqual({ strength: 0.15, noise: 0 });
    expect(audioModeDefaults('cover', 'x')).toEqual({ strength: 0.15, noise: 0.12 });
    expect(audioModeDefaults('repaint', 'x')).toBeNull();
  });

  it('is the only mode that keeps the fields typed', () => {
    expect(keepsCreateFields('melody')).toBe(true);
    expect(keepsCreateFields('cover')).toBe(false);
  });
});

describe('modes that need a source audio', () => {
  it('include Melody, so Create says the guide is missing', () => {
    for (const mode of ['cover', 'reverse', 'speed', 'crop', 'extend', 'melody'] as const) expect(needsSource(mode)).toBe(true);
    for (const mode of ['inspiration', 'repaint', 'lego'] as const) expect(needsSource(mode)).toBe(false);
  });
});
