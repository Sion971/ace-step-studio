// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let trackAnalysis: unknown = null;
let training = false;
let lyrics: string | null = null;
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(async (sql: string) => sql.includes('reference_tracks')
    ? { rows: trackAnalysis ? [{ analysis: JSON.stringify(trackAnalysis) }] : [] }
    : { rows: [{ lyrics, generation_params: JSON.stringify({ vocalLanguage: 'fr' }) }] }) },
}));
vi.mock('./training-runner.js', () => ({ trainingRunner: { isRunning: () => training } }));
vi.mock('./whisper.js', async (original) => ({ ...(await original() as object), transcribeWordsWithWhisper: vi.fn(async () => null) }));
import { findHeardWords, wordsCacheFile } from './video-words.js';

let dir = '';
let audio = '';
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'words-'));
  audio = path.join(dir, 'song.flac');
  writeFileSync(audio, 'x');
  trackAnalysis = null;
  training = false;
  lyrics = null;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const heard = { language: 'fr', words: [{ start: 10.2, end: 10.5, word: ' Merci' }] };

describe('words heard for the karaoke', () => {
  it('an import uses the words its analysis kept, without Whisper', async () => {
    trackAnalysis = { words: [[10.2, ' Merci']] };
    const transcribe = vi.fn();
    const r = await findHeardWords('/audio/reference-tracks/u/1.mp3', audio, { whisper: true, transcribe });
    expect(r.source).toBe('analysis');
    expect(r.words[0]).toMatchObject({ start: 10.2, word: ' Merci' });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('a song is heard once by Whisper (in its language), then the kept words are reused', async () => {
    const transcribe = vi.fn(async () => heard);
    const first = await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe });
    expect(first.source).toBe('whisper');
    expect(transcribe).toHaveBeenCalledWith(expect.any(Buffer), 'song.flac', 'fr', undefined);
    expect(JSON.parse(readFileSync(wordsCacheFile(audio), 'utf8')).words).toEqual([[10.2, ' Merci']]);
    const second = await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe });
    expect(second.source).toBe('cache');
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('no Whisper run while a LoRA training uses the card, or when nothing was heard', async () => {
    training = true;
    const transcribe = vi.fn(async () => heard);
    expect((await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe })).source).toBe('none');
    expect(transcribe).not.toHaveBeenCalled();
    training = false;
    const silent = vi.fn(async () => ({ language: '', words: [] }));
    expect((await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe: silent })).source).toBe('none');
    expect(existsSync(wordsCacheFile(audio))).toBe(false);
  });
});

describe('a song generated with the wrong sung language', () => {
  const words = (text: string, language: string) => ({ language, words: text.split(' ').map((word, i) => ({ start: i, end: i + 0.5, word: ` ${word}` })) });
  const wrong = words('power sue la root', 'fr');
  const right = words('deux silhouettes sous un ciel qui pleure', 'en');
  beforeEach(() => { lyrics = '[Verse 1]\nDeux silhouettes\nSous un ciel qui pleure'; });

  it('is heard again, Whisper finding the language, when almost no word matches the lyrics', async () => {
    const transcribe = vi.fn().mockResolvedValueOnce(wrong).mockResolvedValueOnce(right);
    const r = await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe });
    expect(transcribe.mock.calls.map((c) => c[2])).toEqual(['fr', null]);
    expect(r.words).toHaveLength(7);
    expect((await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe })).words).toHaveLength(7);
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it('keeps the better of the two, and does not start again at each opening', async () => {
    const transcribe = vi.fn().mockResolvedValueOnce(words('deux power', 'fr')).mockResolvedValueOnce(words('nothing at all', 'en'));
    expect((await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe })).words[0].word).toBe(' deux');
    expect((await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe })).source).toBe('cache');
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it('is heard again too when the few words were kept by an earlier version', async () => {
    writeFileSync(wordsCacheFile(audio), JSON.stringify({ language: 'fr', words: [[0, ' power'], [1, ' root']] }));
    const transcribe = vi.fn().mockResolvedValue(right);
    const r = await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe });
    expect(transcribe.mock.calls.map((c) => c[2])).toEqual([null]);
    expect(r).toMatchObject({ source: 'whisper', words: { length: 7 } });
  });

  it('keeps those few words while Whisper may not run', async () => {
    writeFileSync(wordsCacheFile(audio), JSON.stringify({ language: 'fr', words: [[0, ' power']] }));
    training = true;
    expect((await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe: vi.fn() })).source).toBe('cache');
  });

  it('is heard once when enough words match', async () => {
    const transcribe = vi.fn().mockResolvedValue(right);
    await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe });
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('is not heard again once the window is closed', async () => {
    const controller = new AbortController();
    const transcribe = vi.fn(async () => { controller.abort(); return wrong; });
    await findHeardWords('/audio/u/s.flac', audio, { whisper: true, transcribe, signal: controller.signal });
    expect(transcribe).toHaveBeenCalledTimes(1);
  });
});
