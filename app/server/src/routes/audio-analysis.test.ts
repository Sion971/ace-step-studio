// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const analyze = vi.fn();
const hasUnfinishedGeneration = vi.fn(() => false);
vi.mock('../services/engine-service.js', () => ({ analyzeWithEngine: analyze }));
const transcribe = vi.fn(async () => null as { text: string; language: string } | null);
vi.mock('../services/whisper.js', () => ({ transcribeWithWhisperDetailed: (...a: unknown[]) => (transcribe as any)(...a) }));
vi.mock('fs', async (orig) => ({ ...(await orig() as object), promises: { ...((await orig() as any).promises), readFile: async () => Buffer.from('x') } }));
vi.mock('../services/acestep.js', () => ({ resolveAudioPath: (u: string) => u, prepareAudioPath: async (u: string) => (u.includes('gone') ? null : '/tmp/a.mp3'), hasUnfinishedGeneration: () => hasUnfinishedGeneration() }));
const findTrackIdByUrl = vi.fn(async () => null as string | null);
const saveTrackAnalysis = vi.fn(async () => undefined);
vi.mock('../services/track-analysis.js', () => ({ findTrackIdByUrl: (...a: unknown[]) => (findTrackIdByUrl as any)(...a), saveTrackAnalysis: (...a: unknown[]) => (saveTrackAnalysis as any)(...a) }));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (req: { user?: unknown }, _res: unknown, next: () => void) => { req.user = { id: 'u1' }; next(); } }));

const song = vi.hoisted(() => ({ rows: [] as unknown[], asked: [] as unknown[] }));
vi.mock('../db/pool.js', () => ({ pool: { query: async (_sql: string, values: unknown[]) => { song.asked = values; return { rows: song.rows }; } } }));

const { default: router } = await import('./audio-analysis.js');
const { trainingRunner } = await import('../services/training-runner.js');

describe('POST /api/audio-analysis', () => {
  let server: Server;
  let url: string;
  beforeEach(async () => {
    song.rows = [];
    analyze.mockReset();
    findTrackIdByUrl.mockReset().mockResolvedValue(null);
    saveTrackAnalysis.mockReset();
    transcribe.mockReset().mockResolvedValue(null);
    hasUnfinishedGeneration.mockReturnValue(false);
    const app = express();
    app.use(express.json());
    app.use('/api/audio-analysis', router);
    await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/audio-analysis`;
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
  });
  const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('is refused while a LoRA trains: the engine is stopped', async () => {
    const running = vi.spyOn(trainingRunner, 'isRunning').mockReturnValue(true);
    const r = await post({ audioUrl: '/audio/a.mp3' });
    running.mockRestore();
    expect(r.status).toBe(409);
    expect(analyze).not.toHaveBeenCalled();
  });

  it('says that the file is not there: 404', async () => {
    expect((await post({ audioUrl: '/audio/gone.mp3' })).status).toBe(404);
    expect(analyze).not.toHaveBeenCalled();
  });

  it('returns what the engine understood', async () => {
    analyze.mockResolvedValueOnce({ understood: true, status: 'ok', caption: 'pop', lyrics: 'la', bpm: 100, duration: 60, key_scale: 'C major', language: 'en', time_signature: '4' });
    const r = await post({ audioUrl: '/audio/a.mp3' });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { analysis: { bpm: number } }).analysis.bpm).toBe(100);
  });
  it('keeps the analysis with the imported audio it belongs to', async () => {
    findTrackIdByUrl.mockResolvedValue('t1');
    analyze.mockResolvedValueOnce({ understood: true, status: 'ok', caption: 'pop', lyrics: 'la', bpm: 100, duration: 60, key_scale: 'C major', language: 'en', time_signature: '4' });
    const body = (await (await post({ audioUrl: '/audio/a.mp3' })).json()) as { saved: boolean };
    expect(body.saved).toBe(true);
    expect(findTrackIdByUrl).toHaveBeenCalledWith('u1', '/audio/a.mp3');
    expect(saveTrackAnalysis).toHaveBeenCalledWith('t1', expect.objectContaining({ bpm: 100 }));
  });
  it('still answers when saving fails, and saves nothing for a song that is not an import', async () => {
    findTrackIdByUrl.mockRejectedValueOnce(new Error('db'));
    analyze.mockResolvedValue({ understood: true, status: 'ok', caption: 'pop', lyrics: 'la', bpm: 100, duration: 60, key_scale: 'C major', language: 'en', time_signature: '4' });
    expect(((await (await post({ audioUrl: '/a.mp3' })).json()) as { saved: boolean }).saved).toBe(false);
    expect(((await (await post({ audioUrl: '/b.mp3' })).json()) as { saved: boolean }).saved).toBe(false);
    expect(saveTrackAnalysis).not.toHaveBeenCalled();
  });
  it('puts Whisper\'s lyrics in place of the model\'s when it is installed', async () => {
    transcribe.mockResolvedValue({ text: 'Dieu est Esprit', language: 'fr' });
    analyze.mockResolvedValueOnce({ understood: true, status: 'ok', caption: 'pop', lyrics: 'invented english', bpm: 100, duration: 60, key_scale: 'C major', language: 'en', time_signature: '4' });
    const body = (await (await post({ audioUrl: '/audio/a.mp3' })).json()) as { analysis: { lyrics: string; language: string; lyricsSource: string } };
    expect(body.analysis).toMatchObject({ lyrics: 'Dieu est Esprit', language: 'fr', lyricsSource: 'whisper' });
  });
  it('gives a song made here its own lyrics, without Whisper', async () => {
    song.rows = [{ lyrics: '[Verse]\nQuand la nuit est longue', generation_params: JSON.stringify({ vocalLanguage: 'fr' }) }];
    analyze.mockResolvedValueOnce({ status: 'ok', caption: 'pop', lyrics: 'invented', bpm: 100, language: 'en' });
    const body = (await (await post({ audioUrl: '/audio/u1/a.mp3' })).json()) as { analysis: unknown };
    expect(body.analysis).toMatchObject({ available: true, lyrics: '[Verse]\nQuand la nuit est longue', language: 'fr', lyricsSource: 'song', bpm: 100 });
    expect(song.asked).toEqual(['u1', '/audio/u1/a.mp3']);
    expect(transcribe).not.toHaveBeenCalled();
  });
  it('listens to a song made here whose lyrics are missing or only say it is instrumental', async () => {
    for (const lyrics of ['', '[Instrumental]', '[Intro]\n[Solo]']) {
      song.rows = [{ lyrics, generation_params: '{}' }];
      transcribe.mockResolvedValue({ text: 'la la', language: 'fr' });
      analyze.mockResolvedValueOnce({ caption: 'pop' });
      const body = (await (await post({ audioUrl: '/audio/u1/a.mp3' })).json()) as { analysis: unknown };
      expect(body.analysis).toMatchObject({ lyrics: 'la la', lyricsSource: 'whisper' });
    }
  });
  it('asks for the audio', async () => {
    expect((await post({})).status).toBe(400);
  });
  it('refuses while a generation runs (same card)', async () => {
    hasUnfinishedGeneration.mockReturnValue(true);
    expect((await post({ audioUrl: '/a.mp3' })).status).toBe(409);
    expect(analyze).not.toHaveBeenCalled();
  });
  it('reports an engine failure and frees the slot', async () => {
    analyze.mockRejectedValueOnce(new Error('boom'));
    expect((await post({ audioUrl: '/a.mp3' })).status).toBe(500);
    analyze.mockResolvedValueOnce({ caption: 'x' });
    expect((await post({ audioUrl: '/a.mp3' })).status).toBe(200);
  });
});
