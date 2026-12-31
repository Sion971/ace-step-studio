// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { gradioAudioExtension, isSongFile } from './gradio-audio-ext.js';

describe('gradioAudioExtension', () => {
  it('keeps the format the engine really wrote', () => {
    expect(gradioAudioExtension('/tmp/gradio/abc/key.mp3', 'mp3')).toBe('.mp3');
    expect(gradioAudioExtension('/tmp/gradio/abc/key.flac', 'mp3')).toBe('.flac');
  });

  it('names a WAV fallback .wav, not after the requested MP3', () => {
    expect(gradioAudioExtension('/tmp/gradio/abc/key.wav', 'mp3')).toBe('.wav');
    expect(gradioAudioExtension('C:/out/key_fallback_1a2b3c4d.WAV', 'mp3')).toBe('.wav');
  });

  it('falls back to the requested format for a name without a known extension', () => {
    expect(gradioAudioExtension('', 'mp3')).toBe('.mp3');
    expect(gradioAudioExtension('/tmp/gradio/blob', 'flac')).toBe('.flac');
    expect(gradioAudioExtension('/tmp/file.bin', 'mp3')).toBe('.mp3');
  });

  it('ignores a query string', () => {
    expect(gradioAudioExtension('/file=/tmp/key.wav?download=1', 'mp3')).toBe('.wav');
  });
});

it('takes every format the engine writes for a song, Opus and AAC included (made, then thrown away)', () => {
  for (const ext of ['mp3', 'flac', 'wav', 'opus', 'aac', 'OGG']) expect(isSongFile(`/out/key.${ext}`), ext).toBe(true);
  for (const name of ['/out/key.json', '/out/key.lrc', '/out/mp3', '']) expect(isSongFile(name), name).toBe(false);
});
