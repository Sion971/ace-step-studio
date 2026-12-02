// @vitest-environment node
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { localAudioFile, isInsideAny, studioAudioPath, removeEngineCopy } from './local-audio.js';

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

describe('removeEngineCopy', () => {
  it("deletes the engine's temporary copy at the root of the audio folder once the song is stored", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'engine-copy-'));
    writeFileSync(path.join(dir, 'job_1793013945065_fh7tyjv_0.flac'), 'x');
    expect(await removeEngineCopy('/audio/job_1793013945065_fh7tyjv_0.flac', dir)).toBe(true);
    expect(existsSync(path.join(dir, 'job_1793013945065_fh7tyjv_0.flac'))).toBe(false);
    writeFileSync(path.join(dir, 'job_1793013945065_fh7tyjv_mix_1.flac'), 'x');
    expect(await removeEngineCopy('/audio/job_1793013945065_fh7tyjv_mix_1.flac', dir)).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
  it('touches nothing else: a stored song, a sub-folder, a way out, a remote address, a missing file', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'engine-copy-'));
    mkdirSync(path.join(dir, 'u1'));
    writeFileSync(path.join(dir, 'u1', 'job_1_0.flac'), 'x');
    writeFileSync(path.join(dir, 'song.flac'), 'x');
    for (const url of ['/audio/u1/job_1_0.flac', '/audio/song.flac', '/audio/../job_1_0.flac', 'http://host:8001/job_1_0.flac', '/audio/job_9_0.flac'])
      expect(await removeEngineCopy(url, dir), url).toBe(false);
    expect(existsSync(path.join(dir, 'u1', 'job_1_0.flac'))).toBe(true);
    expect(existsSync(path.join(dir, 'song.flac'))).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});
