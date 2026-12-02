// @vitest-environment node
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { localAudioFile, isInsideAny, studioAudioPath } from './local-audio.js';

const DIR = path.resolve('/srv/studio/public/audio');

describe('localAudioFile', () => {
  it('finds the file behind a Studio audio URL, relative or on the Studio address', () => {
    expect(localAudioFile('/audio/reference-tracks/u1/1.mp3', DIR)).toBe(path.join(DIR, 'reference-tracks/u1/1.mp3'));
    expect(localAudioFile('http://localhost:3001/audio/songs/a%20b.flac', DIR)).toBe(path.join(DIR, 'songs/a b.flac'));
  });

  it('refuses what is not an audio file of the Studio', () => {
    for (const url of ['/audio/../db.sqlite', '/audio/%2e%2e/secret', '/other/x.mp3', 'https://example.com/x.mp3', '', null, 42, '/audio/'])
      expect(localAudioFile(url, DIR), String(url)).toBeNull();
  });
});

describe('isInsideAny', () => {
  const ROOTS = [path.resolve('/srv/studio'), path.resolve('/tmp/gradio')];
  it('accepts a file under one of the folders', () => {
    expect(isInsideAny('/srv/studio/ACE-Step-1.5/gradio_outputs/a.flac', ROOTS)).toBe(true);
    expect(isInsideAny('/tmp/gradio/abc/out.wav', ROOTS)).toBe(true);
  });
  it('refuses anything else, a way out with ".." or a folder that only starts with the same name', () => {
    for (const p of ['/etc/passwd', '/srv/studio/../../etc/passwd', '/srv/studio-other/x.wav', '/srv/studio', '/home/u/.ssh/id_rsa'])
      expect(isInsideAny(p, ROOTS), p).toBe(false);
  });
});

describe('studioAudioPath', () => {
  const AUDIO = path.resolve('/srv/studio/app/server/public/audio');
  const ROOTS = [path.resolve('/srv/studio'), path.resolve('/tmp/gradio')];
  it('turns a Studio audio URL into its file, on its own address too', () => {
    expect(studioAudioPath('/audio/u1/a.mp3', AUDIO, ROOTS)).toBe(path.join(AUDIO, 'u1/a.mp3'));
    expect(studioAudioPath('http://localhost:3001/audio/u1/a.mp3', AUDIO, ROOTS)).toBe(path.join(AUDIO, 'u1/a.mp3'));
  });
  it('keeps a file of the Studio or Gradio folders (engine outputs, uploads)', () => {
    expect(studioAudioPath('/srv/studio/temp/gradio/x/b.wav', AUDIO, ROOTS)).toBe(path.resolve('/srv/studio/temp/gradio/x/b.wav'));
    expect(studioAudioPath('/tmp/gradio/abc/c.flac', AUDIO, ROOTS)).toBe(path.resolve('/tmp/gradio/abc/c.flac'));
  });
  it('gives nothing for a path out of those folders, "/audio/.." included', () => {
    for (const p of ['/audio/../../../etc/passwd', '/etc/passwd', '/home/u/.ssh/id_rsa', '/srv/studio/../etc/x.wav', 'relative/x.wav', ''])
      expect(studioAudioPath(p, AUDIO, ROOTS), p).toBe('');
  });
  it('leaves an outside web address as it is (the caller fetches it, it is not a file)', () => {
    expect(studioAudioPath('https://example.com/a.mp3', AUDIO, ROOTS)).toBe('https://example.com/a.mp3');
  });
});
