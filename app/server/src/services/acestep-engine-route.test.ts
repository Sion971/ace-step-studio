// @vitest-environment node
// A generation goes through the engine's JSON route: the files by their path, the results by their name.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, existsSync, rmSync, mkdirSync, readFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const AUDIO_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/audio');
const sent: Array<Record<string, unknown>> = [];
let reply: unknown;

vi.mock('./engine-generate.js', () => ({
  runEngineGeneration: async (body: Record<string, unknown>) => {
    sent.push(body);
    if (reply instanceof Error) throw reply;
    return reply;
  },
}));
vi.mock('./engine-available.js', () => ({ isEngineAvailable: async () => true }));
vi.mock('./model-switch.js', () => ({ isModelSwitching: () => false, waitForModelSwitch: async () => true }));
vi.mock('./pipeline-manager.js', () => ({ pipelineManager: { restartEngine: () => false, whenReady: async () => true, getLimits: () => null } }));
vi.mock('./audio-duration.js', () => ({ getAudioDuration: () => 42 }));

const { generateMusicViaAPI, getJobStatus } = await import('./acestep.js');

const cleanup: string[] = [];
afterEach(() => { for (const p of cleanup.splice(0)) rmSync(p, { recursive: true, force: true }); });

async function finished(jobId: string) {
  for (let i = 0; i < 300; i++) {
    const s = await getJobStatus(jobId);
    if (s.status === 'succeeded' || s.status === 'failed') return s;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('the job never finished');
}

describe('a generation through the engine route', () => {
  it('sends the source as a local path and keeps the files, timing, seeds and stages it gets back', async () => {
    mkdirSync(AUDIO_DIR, { recursive: true });
    const srcName = `engine-route-test-${Date.now()}.mp3`;
    writeFileSync(path.join(AUDIO_DIR, srcName), 'source');
    cleanup.push(path.join(AUDIO_DIR, srcName));
    const outDir = mkdtempSync(path.join(os.tmpdir(), 'engine-out-'));
    cleanup.push(outDir);
    writeFileSync(path.join(outDir, 'a.flac'), 'song bytes');
    reply = {
      audio_paths: [path.join(outDir, 'a.flac')], files: [path.join(outDir, 'a.flac'), path.join(outDir, 'a.json')],
      generation_info: '**🎵 Generation Info**\n- BPM: 96\n- LM phase: 3.0s\n- DiT phase: 12.0s\n- VAE decode: 2.0s',
      status: 'Generation Complete', seed: '831001', lrcs: ['[00:01.00]la la', ''], scores: ['Done!'],
    };

    const { jobId } = await generateMusicViaAPI({
      taskType: 'cover', customMode: true, style: 'pop', lyrics: '[verse]\nla la', sourceAudioUrl: `/audio/${srcName}`,
      audioFormat: 'flac', seed: 5, randomSeed: false,
    } as any);
    const status = await finished(jobId);
    expect(status.status).toBe('succeeded');

    const body = sent.at(-1)!;
    expect(body.src_audio).toBe(path.join(AUDIO_DIR, srcName));
    expect(body.reference_audio).toBeNull();
    expect(body.seed).toBe('5');
    // The very fields the engine takes (generation.FIELDS), no more, no fewer.
    const engineSource = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),
      '../../../../ACE-Step-1.5/acestep/studio_api/generation.py'), 'utf8');
    const fieldsBlock = engineSource.slice(engineSource.indexOf('FIELDS = ('), engineSource.indexOf('FILE_FIELDS'));
    const engineFields = [...fieldsBlock.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
    expect(engineFields.length).toBeGreaterThan(70);
    expect(Object.keys(body).sort()).toEqual([...engineFields].sort());

    const url = status.result!.audioUrls[0];
    const copied = path.join(AUDIO_DIR, path.basename(url));
    cleanup.push(copied);
    expect(readFileSync(copied, 'utf8')).toBe('song bytes');
    expect(url.endsWith('.flac')).toBe(true);
    expect(status.result!.lrcData).toEqual(['[00:01.00]la la']);
    expect(status.result!.seeds).toEqual([831001]);
    expect(status.result!.bpm).toBe(96);
    expect(status.result!.stages).toEqual({ lmSeconds: 3, ditSeconds: 10, vaeSeconds: 2 });
    expect(status.result!.duration).toBe(42);
  });

  it("leaves nothing in the engine's own folder once the song is copied", async () => {
    const batch = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../ACE-Step-1.5/gradio_outputs', `batch_${Date.now()}`);
    mkdirSync(batch, { recursive: true });
    cleanup.push(batch);
    writeFileSync(path.join(batch, 'a.flac'), 'song bytes');
    writeFileSync(path.join(batch, 'a.json'), '{}');
    reply = { audio_paths: [path.join(batch, 'a.flac')], files: [], generation_info: '', status: 'Generation Complete', seed: '1', lrcs: [], scores: [] };
    const { jobId } = await generateMusicViaAPI({ taskType: 'text2music', style: 'pop', lyrics: '', duration: 30, audioFormat: 'flac' } as any);
    const status = await finished(jobId);
    const copied = path.join(AUDIO_DIR, path.basename(status.result!.audioUrls[0]));
    cleanup.push(copied);
    expect(readFileSync(copied, 'utf8')).toBe('song bytes');
    expect(existsSync(batch)).toBe(false);
  });

  it('never sends lyrics with a track without a voice, whatever asked for it', async () => {
    mkdirSync(AUDIO_DIR, { recursive: true });
    const srcName = `engine-route-extract-${Date.now()}.mp3`;
    writeFileSync(path.join(AUDIO_DIR, srcName), 'source');
    cleanup.push(path.join(AUDIO_DIR, srcName));
    reply = new Error('stop here');
    const send = async (trackName: string, instrumental: boolean, task: Record<string, unknown> = {}) => {
      const { jobId } = await generateMusicViaAPI({
        taskType: 'extract', trackName, instrumental, customMode: true, style: 'pop, male vocals', lyrics: '[verse]\nla la', vocalLanguage: 'fr',
        ditModel: 'acestep-v15-xl-base', sourceAudioUrl: `/audio/${srcName}`, ...task,
      } as any);
      await finished(jobId);
      const { captions, lyrics, vocal_language } = sent.at(-1)!;
      return [captions, lyrics, vocal_language];
    };
    expect(await send('drums', false)).toEqual(['drums', '', 'unknown']);
    expect(await send('drums', true)).toEqual(['drums', '', 'unknown']);
    expect(await send('vocals', false)).toEqual(['vocals', '[verse]\nla la', 'fr']);
    // Lego and Complete: the same, but the style describes the track to play.
    const style = 'soft brushes';
    expect(await send('drums', false, { taskType: 'lego', style })).toEqual([style, '', 'unknown']);
    expect(await send('vocals', false, { taskType: 'lego', style })).toEqual([style, '[verse]\nla la', 'fr']);
    expect(await send('', false, { taskType: 'complete', style, completeTrackClasses: ['drums', 'bass'] })).toEqual([style, '', 'unknown']);
    expect(await send('', false, { taskType: 'complete', style, completeTrackClasses: ['drums', 'vocals'] })).toEqual([style, '[verse]\nla la', 'fr']);
  });

  // Its plan was the one of another song, 143 BPM in E major over a source of 70: the engine played the brass on it, and did not read the source.
  it('asks nothing of the language model for a track of a song: the source is what it is played on', async () => {
    mkdirSync(AUDIO_DIR, { recursive: true });
    const srcName = `engine-route-thinking-${Date.now()}.mp3`;
    writeFileSync(path.join(AUDIO_DIR, srcName), 'source');
    cleanup.push(path.join(AUDIO_DIR, srcName));
    const asked = async (params: object) => {
      reply = new Error('stop here');
      await finished((await generateMusicViaAPI({ customMode: true, style: 'pop', lyrics: '', thinking: true, enhance: true, ditModel: 'acestep-v15-xl-base', ...params } as any)).jobId);
      const body = sent.at(-1)!;
      return [body.think_checkbox, body.use_cot_metas, body.use_cot_caption, body.use_cot_language];
    };
    for (const taskType of ['lego', 'complete', 'extract']) {
      expect(await asked({ taskType, trackName: 'brass', completeTrackClasses: ['brass'], sourceAudioUrl: `/audio/${srcName}` }), taskType).toEqual([false, false, false, false]);
    }
    expect(await asked({})).toEqual([true, true, true, true]);
  });

  it('asks for an instrumental with the word the engine reads, not with empty lyrics', async () => {
    mkdirSync(AUDIO_DIR, { recursive: true });
    const srcName = `engine-route-instrumental-${Date.now()}.mp3`;
    writeFileSync(path.join(AUDIO_DIR, srcName), 'source');
    cleanup.push(path.join(AUDIO_DIR, srcName));
    const source = { ditModel: 'acestep-v15-xl-base', sourceAudioUrl: `/audio/${srcName}` };
    const send = async (params: object) => {
      reply = new Error('stop here');
      await finished((await generateMusicViaAPI({ customMode: true, instrumental: true, style: 'pop', lyrics: '[verse]\nla la', vocalLanguage: 'fr', ...params } as any)).jobId);
      const { lyrics, vocal_language, auto_lrc } = sent.at(-1)!;
      return [lyrics, vocal_language, auto_lrc];
    };
    expect(await send({ getLrc: true })).toEqual(['[Instrumental]', 'unknown', false]);
    expect(await send({ taskType: 'cover', ...source })).toEqual(['[Instrumental]', 'unknown', false]);
    // One track of a song: no text at all, as before.
    expect((await send({ taskType: 'lego', trackName: 'drums', ...source }))[0]).toBe('');
    expect((await send({ taskType: 'lego', trackName: 'vocals', ...source }))[0]).toBe('');
    expect((await send({ instrumental: false }))).toEqual(['[verse]\nla la', 'fr', false]);
  });

  it('estimates the length from the lyrics when the language model is not to choose it', async () => {
    const lyrics = Array.from({ length: 40 }, (_, i) => `Une ligne chantée numéro ${i}`).join('\n');
    const length = async (more: object) => {
      reply = new Error('enough');
      await finished((await generateMusicViaAPI({ customMode: true, style: 'pop', lyrics, thinking: true, ...more } as any)).jobId);
      return sent.at(-1)!.audio_duration as number;
    };
    expect(await length({})).toBe(-1); // it chooses it
    expect(await length({ useCotMetas: false })).toBeGreaterThan(60);
    expect(await length({ useCotMetas: false, duration: 200 })).toBe(200);
  });

  it('tells how many songs are missing when the engine made fewer than asked', async () => {
    const outDir = mkdtempSync(path.join(os.tmpdir(), 'engine-out-'));
    cleanup.push(outDir);
    const made = async (batchSize: number) => {
      const songs = ['a.flac', 'b.flac'].map((name) => path.join(outDir, name));
      for (const song of songs) writeFileSync(song, 'song bytes');
      reply = { audio_paths: songs, files: songs, generation_info: '', status: 'ok', seed: '1,2', lrcs: [], scores: [] };
      const { jobId } = await generateMusicViaAPI({ customMode: true, style: 'pop', lyrics: '', audioFormat: 'flac', batchSize } as any);
      const { result } = await finished(jobId);
      cleanup.push(...result!.audioUrls.map((url) => path.join(AUDIO_DIR, path.basename(url))));
      return [result!.made, result!.asked];
    };
    expect(await made(4)).toEqual([2, 4]);
    expect(await made(2)).toEqual([undefined, undefined]);
  });

  it('fails with the engine\'s words', async () => {
    reply = new Error('The engine refused the generation: missing: shift');
    const { jobId } = await generateMusicViaAPI({ taskType: 'text2music', style: 'pop', lyrics: '', duration: 30 } as any);
    const status = await finished(jobId);
    expect(status.status).toBe('failed');
    expect(status.error).toContain('missing: shift');
    expect(existsSync(AUDIO_DIR)).toBe(true);
  });
});
