// @vitest-environment node
// The dataset routes of the Train tab against the engine's JSON routes: what is sent by name, what the interface gets.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(tmpdir(), 'training-dataset-'));
const config = vi.hoisted(() => ({ acestep: { apiUrl: '' }, datasets: { dir: '', uploadsDir: '' }, database: { path: '' }, pipeline: { aceStepDir: '', port: 1 } }));
config.datasets.dir = path.join(root, 'ACE-Step-1.5', 'datasets');
config.datasets.uploadsDir = path.join(config.datasets.dir, 'uploads');
vi.mock('../config/index.js', () => ({ config }));
vi.mock('../middleware/auth.js', () => ({ authMiddleware: (_q: unknown, _s: unknown, next: () => void) => next() }));
vi.mock('../services/training-runner.js', () => ({ trainingRunner: { isRunning: () => false } }));
vi.mock('../services/pipeline-manager.js', () => ({ pipelineManager: {} }));
vi.mock('../services/benchmark-instance.js', () => ({ benchmarkRunner: { isRunning: () => false } }));
vi.mock('../services/acestep.js', () => ({ resolvePythonPath: () => 'python' }));
vi.mock('../services/audio-duration.js', () => ({ getAudioDuration: () => 60 }));

const songs = path.join(root, 'elsewhere');
const song = path.join(songs, 'one.wav');
const datasetFile = path.join(config.datasets.dir, 'set.json');
const sample = {
  audio: song, filename: 'one.wav', caption: 'pop', genre: 'g', prompt_override: 'Genre', lyrics: 'la', bpm: 120, key_scale: 'C major',
  time_signature: '4', duration: 61.3, language: 'fr', instrumental: false, raw_lyrics: 'raw',
};
const shown = {
  audio: song, filename: 'one.wav', caption: 'pop', genre: 'g', promptOverride: 'Genre', lyrics: 'la', bpm: 120, key: 'C major',
  timeSignature: '4', duration: 61.3, language: 'fr', instrumental: false, rawLyrics: 'raw',
};
const table = { headers: ['#', 'Filename'], data: [[0, 'one.wav']] };
const loaded = {
  status: '📂 Loaded dataset: mine', table, count: 1, sample,
  settings: { name: 'mine', custom_tag: 'tag', tag_position: 'append', all_instrumental: false, genre_ratio: 20 },
};

const seen: Array<{ route: string; body: unknown }> = [];
let answers: Record<string, unknown> = {};
let engine: Server;
let app: Server;
let base = '';
const listen = async (s: Server) => {
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

beforeAll(async () => {
  process.env.ACESTEP_PATH = path.join(root, 'ACE-Step-1.5');
  mkdirSync(config.datasets.dir, { recursive: true });
  mkdirSync(songs);
  writeFileSync(song, 'audio');
  writeFileSync(datasetFile, JSON.stringify({ metadata: {}, samples: [{ audio_path: song, filename: 'one.wav' }] }));
  engine = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const name = req.url!.replace('/v1/studio/', '');
      seen.push({ route: name, body: raw ? JSON.parse(raw) : undefined });
      const known = name in answers;
      res.writeHead(known ? 200 : 500, { 'Content-Type': 'application/json' }).end(JSON.stringify(known ? answers[name] : { detail: 'engine trouble' }));
    });
  });
  config.acestep.apiUrl = await listen(engine);
  const { default: router } = await import('./training.js');
  app = createServer(express().use(express.json()).use(router));
  base = await listen(app);
});
afterAll(() => { engine.close(); app.close(); delete process.env.ACESTEP_PATH; rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { seen.length = 0; answers = {}; });

const post = async (route: string, body: object) => {
  const r = await fetch(`${base}/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as Record<string, unknown> };
};
const task = (route: string, result: object) => ({ [route]: { task_id: 't' }, 'tasks/t': { status: 'succeeded', result } });

describe('loading a dataset', () => {
  it('gives the interface the first sample, the table and the settings', async () => {
    answers = { 'dataset/load': loaded };
    const r = await post('load-dataset', { datasetPath: datasetFile });
    expect(r).toEqual({ status: 200, body: {
      status: loaded.status, dataframe: table, sampleCount: 1, sample: { index: 0, ...shown },
      settings: { datasetName: 'mine', customTag: 'tag', tagPosition: 'append', allInstrumental: false, genreRatio: 20 },
    } });
    expect(seen).toEqual([{ route: 'dataset/load', body: { path: datasetFile } }]);
  });

  it('serves the song of the sample shown, wherever its folder is, and no other file there', async () => {
    writeFileSync(path.join(songs, 'other.wav'), 'x');
    answers = { 'dataset/load': loaded };
    await post('load-dataset', { datasetPath: datasetFile });
    const play = (f: string) => fetch(`${base}/audio?path=${encodeURIComponent(f)}`).then((r) => r.status);
    expect(await play(song)).toBe(200);
    expect(await play(path.join(songs, 'other.wav'))).toBe(403);
  });

  it('gives back the dataset the engine holds, for a tab that comes back', async () => {
    answers = { dataset: { ...loaded, path: datasetFile } };
    const r = await fetch(`${base}/current-dataset`);
    expect(await r.json()).toMatchObject({ datasetPath: datasetFile, sampleCount: 1, sample: shown, settings: { customTag: 'tag' }, dataframe: table });
  });

  it('builds a dataset and loads it', async () => {
    answers = { 'dataset/load': loaded };
    const r = await post('build-dataset', { datasetName: 'mine', sourceDir: songs });
    const file = path.join(config.datasets.dir, 'mine.json');
    expect(r.body).toMatchObject({ status: loaded.status, sampleCount: 2, datasetPath: file, sample: shown, settings: { customTag: 'tag' } });
    expect(seen[0].body).toEqual({ path: file });
  });

  it('still builds the file when the engine is stopped', async () => {
    const r = await post('build-dataset', { datasetName: 'mine', sourceDir: songs });
    expect(r.status).toBe(200);
    expect(r.body.dataframe).toBeNull();
    expect(r.body.sampleCount).toBe(2);
  });
});

describe('editing, labelling and saving', () => {
  it('shows a sample', async () => {
    answers = { 'dataset/samples/3': sample };
    expect(await (await fetch(`${base}/sample-preview?idx=3`)).json()).toEqual(shown);
  });

  it('saves the fields of a sample by name', async () => {
    answers = { 'dataset/edit': { status: '✅ Updated', table } };
    const r = await post('save-sample', { sampleIdx: 2, caption: 'c', genre: 'g', promptOverride: 'Caption', lyrics: 'l', bpm: 90, key: 'A minor', timeSignature: '3', language: 'sv', instrumental: false });
    expect(r.body).toEqual({ dataframe: table, status: '✅ Updated' });
    expect(seen[0].body).toEqual({ index: 2, caption: 'c', genre: 'g', prompt_override: 'Caption', lyrics: 'l', bpm: 90, key_scale: 'A minor', time_signature: '3', language: 'sv', instrumental: false });
  });

  it('sends the settings, then the file to write', async () => {
    answers = { 'dataset/settings': { ok: true }, 'dataset/save': { status: '✅ saved' } };
    expect((await post('update-settings', { customTag: '', tagPosition: 'append', allInstrumental: false, genreRatio: 30 })).body.success).toBe(true);
    expect((await post('save-dataset', { savePath: ' ./datasets/a.json ', datasetName: 'a' })).body).toEqual({ status: '✅ saved', path: './datasets/a.json' });
    expect(seen.map((s) => s.body)).toEqual([
      { custom_tag: '', tag_position: 'append', all_instrumental: false, genre_ratio: 30 }, { path: './datasets/a.json', name: 'a' }]);
  });

  it('labels as a task, and says what went wrong when it did (it told to open the engine page)', async () => {
    answers = task('dataset/label', { status: '✅ Labeled', table });
    expect((await post('auto-label', { onlyUnlabeled: true })).body).toEqual({ dataframe: table, status: '✅ Labeled' });
    expect(seen[0].body).toEqual({ skip_metas: false, format_lyrics: false, transcribe_lyrics: false, only_unlabeled: true });
    answers = { 'dataset/label': { task_id: 't' }, 'tasks/t': { status: 'failed', error: 'CUDA out of memory' } };
    expect(await post('auto-label', {})).toEqual({ status: 500, body: { error: 'CUDA out of memory' } });
  }, 10_000);
});

describe('the tensors', () => {
  it('preprocesses the file as a task', async () => {
    answers = task('dataset/preprocess', { status: '✅ Preprocessed 1/1 samples' });
    const out = path.join(root, 'tensors');
    const r = await post('preprocess', { datasetPath: datasetFile, outputDir: out, mode: 'LoKr' });
    expect(r.body).toEqual({ status: 'Preprocessing complete', message: '✅ Preprocessed 1/1 samples', outputDir: out });
    expect(seen[0].body).toEqual({ path: datasetFile, output_dir: out, mode: 'LoKr' });
  });

  it('reports a refusal, and a run where no song succeeded', async () => {
    for (const status of ['❌ No labeled samples.', '✅ Preprocessed 0/3 samples']) {
      answers = task('dataset/preprocess', { status });
      const r = await post('preprocess', { datasetPath: datasetFile });
      expect(r.status).toBe(500);
      expect(r.body.error).toContain(status);
    }
  }, 10_000);

  it('describes a folder of tensors', async () => {
    answers = { 'dataset/tensors': { status: '3 tensors' } };
    expect((await post('load-tensors', { tensorDir: '/t' })).body).toEqual({ status: '3 tensors' });
    expect(seen[0].body).toEqual({ path: '/t' });
  });
});
