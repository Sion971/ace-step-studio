// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { stagedExtension } from './audio-editor.js';

describe('stagedExtension', () => {
  it('keeps the extension of an audio file', () => {
    expect(stagedExtension('Vocals.wav')).toBe('.wav');
    expect(stagedExtension('song.MP3')).toBe('.mp3');
    expect(stagedExtension('a.b.flac')).toBe('.flac');
  });
  it('never keeps an extension a browser would run: the folder is served on the Studio address', () => {
    for (const name of ['x.html', 'x.htm', 'x.svg', 'x.js', 'x.xhtml', 'evil.wav.html', 'noext', ''])
      expect(stagedExtension(name), name).toBe('.wav');
  });
});
