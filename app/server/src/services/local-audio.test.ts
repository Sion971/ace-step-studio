// @vitest-environment node
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { localAudioFile, isInsideAny } from './local-audio.js';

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
