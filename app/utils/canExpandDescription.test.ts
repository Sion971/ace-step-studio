import { describe, expect, it } from 'vitest';
import { canExpandDescription } from './canExpandDescription';

describe('canExpandDescription', () => {
  const f = { description: 'zouk love', style: '', lyrics: '', instrumental: false, taskType: 'text2music' };
  it('the language model writes the song from its description when there are no lyrics', () => {
    expect(canExpandDescription(f)).toBe(true);
    expect(canExpandDescription({ ...f, style: 'pop' })).toBe(true); // the lyrics are still to write
    expect(canExpandDescription({ ...f, instrumental: true })).toBe(true); // the style is
    for (const none of [{ description: ' ' }, { lyrics: '[Verse]\nla' }, { taskType: 'lego' }]) expect(canExpandDescription({ ...f, ...none })).toBe(false);
  });
  // Nothing is left to write: the description of another song gave its tempo, its key and its length to this one (188 BPM, 87 s).
  it('not for an instrumental whose style is written', () => {
    expect(canExpandDescription({ ...f, instrumental: true, style: 'hindi dream pop' })).toBe(false);
  });
});
