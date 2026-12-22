import { describe, expect, it } from 'vitest';
import { roomForLyrics } from './lyricsFit';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `Je marche dans la nuit claire numéro ${i}`).join('\n');

describe('roomForLyrics', () => {
  it('gives the length the lyrics need when the chosen one is too short', () => {
    const needed = roomForLyrics(lines(40), 120, 100, 480)!;
    expect(needed).toBeGreaterThan(180);
    expect(roomForLyrics(lines(40), needed, 100, 480)).toBeNull(); // the length proposed is enough
  });

  it('says nothing within 5 % of it: endings are missing there no more often than above', () => {
    const needed = roomForLyrics(lines(40), 60, 100, 480)!;
    expect(roomForLyrics(lines(40), Math.ceil(needed * 0.95), 100, 480)).toBeNull();
    expect(roomForLyrics(lines(40), Math.floor(needed * 0.94), 100, 480)).toBe(needed);
  });

  it('follows the tempo', () => {
    expect(roomForLyrics(lines(40), 60, 80, 480)!).toBeGreaterThan(roomForLyrics(lines(40), 60, 140, 480)!);
  });

  it('says nothing on auto, without lyrics, for a short text or at the longest length allowed', () => {
    expect(roomForLyrics(lines(40), -1, 100, 480)).toBeNull();
    expect(roomForLyrics('', 30, 100, 480)).toBeNull();
    expect(roomForLyrics(lines(3), 30, 100, 480)).toBeNull();
    expect(roomForLyrics(lines(200), 240, 100, 240)).toBeNull();
  });
});
