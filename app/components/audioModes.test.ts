import { describe, expect, it } from 'vitest';
import { AUDIO_MODE_MAP, audioModeDefaults, keepsCreateFields, needsSource } from './audioModes';

describe('the Melody audio mode', () => {
  it('is a cover of a source', () => {
    expect(AUDIO_MODE_MAP.melody).toMatchObject({ taskType: 'cover', field: 'source', available: true });
  });

  it('starts at the settings that keep the lyrics', () => {
    // Listening tests, December 2026, with the Studio's own synth guide: every line was sung at 5 % on both the XL Merge
    // and the XL Turbo; at 10-15 % the Turbo repeated the bridge or lost the final chorus.
    expect(audioModeDefaults('melody')).toEqual({ strength: 0.05, noise: 0 });
    expect(audioModeDefaults('cover')).toEqual({ strength: 0.15, noise: 0.12 });
    expect(audioModeDefaults('repaint')).toBeNull();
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
