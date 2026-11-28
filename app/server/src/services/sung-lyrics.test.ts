// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { hasSungLyrics } from './sung-lyrics.js';

describe('hasSungLyrics', () => {
  it('finds words to sing, in any script', () => {
    expect(hasSungLyrics('[Verse]\nJe marche dans ses pas')).toBe(true);
    expect(hasSungLyrics('[Chorus]\n夜の街')).toBe(true);
  });

  it('sees no words in an instrumental or in tags only', () => {
    expect(hasSungLyrics('')).toBe(false);
    expect(hasSungLyrics(undefined)).toBe(false);
    expect(hasSungLyrics('[Instrumental]')).toBe(false);
    expect(hasSungLyrics('[Intro]\n[Clean electric guitar riff begins]\n\n[Full band enters]\n\n[Instrumental]')).toBe(false);
  });
});
