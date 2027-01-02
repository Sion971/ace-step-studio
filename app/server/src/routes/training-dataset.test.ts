// @vitest-environment node
// The dataset routes of the Train tab against the engine's JSON routes: what is sent by name, what the interface gets.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
let refused = '';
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
      if (refused) { res.writeHead(422, { 'Content-Type': 'application/json' }).end(JSON.stringify({ detail: refused })); return; }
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
    answers = { dataset: { ...loaded, path: datasetFile, unsaved: true } };
    const r = await fetch(`${base}/current-dataset`);
    expect(await r.json()).toMatchObject({ datasetPath: datasetFile, unsaved: true, sampleCount: 1, sample: shown, settings: { customTag: 'tag' }, dataframe: table });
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

describe('what a new dataset says of the words', () => {
  const folder = path.join(root, 'words');
  const build = async (allInstrumental: boolean) => {
    await post('build-dataset', { datasetName: `words-${allInstrumental}`, sourceDir: folder, allInstrumental });
    const { samples } = JSON.parse(readFileSync(path.join(config.datasets.dir, `words-${allInstrumental}.json`), 'utf8'));
    return Object.fromEntries(samples.map((s: Record<string, unknown>) => [s.filename, [s.lyrics, s.is_instrumental, s.language]]));
  };
  beforeAll(() => {
    mkdirSync(folder);
    for (const f of ['sung.wav', 'bare.wav']) writeFileSync(path.join(folder, f), 'x');
    writeFileSync(path.join(folder, 'sung.txt'), 'my words');
  });

  // The engine's own rule, which "Save the dataset" applied after the page had shown something else.
  it('a song with its text file is sung, whatever the box says; the others follow the box', async () => {
    expect(await build(true)).toEqual({ 'sung.wav': ['my words', false, 'unknown'], 'bare.wav': ['[Instrumental]', true, 'instrumental'] });
    expect(await build(false)).toEqual({ 'sung.wav': ['my words', false, 'unknown'], 'bare.wav': ['[Instrumental]', false, 'unknown'] });
  });
});

describe('the name of a dataset', () => {
  const names = () => readdirSync(config.datasets.dir);

  it('never leads out of the datasets folder, nor to a folder that is not there', async () => {
    for (const [name, file] of [['../../x', '_.._x.json'], ['a/b', 'a_b.json'], ['  ', 'my_lora_dataset.json'], ['..', 'my_lora_dataset.json']]) {
      const r = await post('build-dataset', { datasetName: name, sourceDir: songs });
      expect([r.status, r.body.datasetPath], name).toEqual([200, path.join(config.datasets.dir, file)]);
      expect(names()).toContain(file);
    }
    expect(existsSync(path.join(root, 'x.json'))).toBe(false);
    expect(names()).not.toContain('.json');
  });

  it('gives the songs sent and the dataset built from them the same folder', async () => {
    const form = new FormData();
    form.append('datasetName', '../../out');
    form.append('audio', new Blob(['x']), 'one.mp3');
    const sent = await (await fetch(`${base}/upload-audio`, { method: 'POST', body: form })).json() as { uploadDir: string };
    expect(sent.uploadDir).toBe(path.join(config.datasets.uploadsDir, '_.._out'));
    expect((await post('build-dataset', { datasetName: '../../out' })).body.sampleCount).toBe(1);
  });

  it('a very long one is cut to what a file name can hold', async () => {
    for (const letter of ['a', 'é', '愛']) {
      const r = await post('build-dataset', { datasetName: letter.repeat(300), sourceDir: songs });
      expect(r.status).toBe(200);
      expect(Buffer.byteLength(path.basename(String(r.body.datasetPath)))).toBeLessThanOrEqual(205);
    }
  });

  it('a name that is no text is not one', async () => {
    expect(await post('build-dataset', { datasetName: 'x', sourceDir: { a: 1 } })).toMatchObject({ status: 400, body: { error: 'sourceDir must be the path of a folder' } });
    expect((await post('build-dataset', { datasetName: { a: 1 }, sourceDir: songs })).body.datasetPath).toBe(path.join(config.datasets.dir, 'my_lora_dataset.json'));
  });

  it('a path saved without .json is answered with the file written', async () => {
    answers = { 'dataset/save': { status: '✅ saved' } };
    expect((await post('save-dataset', { savePath: './datasets/bare', datasetName: 'a' })).body.path).toBe('./datasets/bare.json');
    expect((await post('save-dataset', { datasetName: 'a/b' })).body.path).toBe('./datasets/a_b.json');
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
    await post('save-sample', { sampleIdx: 2, bpm: null });
    await post('save-sample', { sampleIdx: 2 });
    expect(seen.slice(1).map((s) => (s.body as { bpm: unknown }).bpm)).toEqual([null, null]); // unknown, not 120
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
    answers = task('dataset/preprocess', { status: '✅ Preprocessed 1/1 samples', left_out: ['two.mp3'], cut: ['one.mp3'], undescribed: ['four.mp3'], no_language: ['five.mp3'], wordless: ['six.mp3'] });
    const out = path.join(root, 'tensors');
    const r = await post('preprocess', { datasetPath: datasetFile, outputDir: out, mode: 'LoKr' });
    expect(r.body).toEqual({ status: 'Preprocessing complete', message: '✅ Preprocessed 1/1 samples', leftOut: ['two.mp3'], cut: ['one.mp3'], undescribed: ['four.mp3'], noLanguage: ['five.mp3'], wordless: ['six.mp3'], outputDir: out });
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

describe('sending the songs', () => {
  const send = async (dataset: string, files: Array<[string, string]>) => {
    const form = new FormData();
    form.append('datasetName', dataset);
    for (const [name, content] of files) form.append('audio', new Blob([content]), name);
    const r = await fetch(`${base}/upload-audio`, { method: 'POST', body: form });
    return { status: r.status, body: await r.json() as { files: Array<{ filename: string; originalName: string; path: string }>; count: number } };
  };
  const kept = (dataset: string) => Object.fromEntries(readdirSync(path.join(config.datasets.uploadsDir, dataset))
    .map((f) => [f, readFileSync(path.join(config.datasets.uploadsDir, dataset, f), 'utf8')]));

  it('keeps every song, whatever the alphabet of its name', async () => {
    const r = await send('names', [['été.mp3', 'a'], ['ûtû.mp3', 'b'], ['主愛.mp3', 'c'], ['사랑.MP3', 'd'], ['Любовь: 1.wav', 'e']]);
    expect(r.status).toBe(200);
    expect(kept('names')).toEqual({ 'été.mp3': 'a', 'ûtû.mp3': 'b', '主愛.mp3': 'c', '사랑.mp3': 'd', 'Любовь_ 1.wav': 'e' });
    expect(r.body.files[0]).toMatchObject({ filename: 'été.mp3', originalName: 'été.mp3', path: path.join(config.datasets.uploadsDir, 'names', 'été.mp3') });
  });

  it('two songs of the same name are both kept, the same song sent again is not doubled', async () => {
    await send('same', [['01.mp3', 'first'], ['01.mp3', 'second']]);
    expect(kept('same')).toEqual({ '01.mp3': 'first', '01-2.mp3': 'second' });
    await send('same', [['01.mp3', 'second'], ['01.mp3', 'third']]);
    expect(kept('same')).toEqual({ '01.mp3': 'first', '01-2.mp3': 'second', '01-3.mp3': 'third' });
  });

  it('a song sent before under the name it had then is recognised', async () => {
    mkdirSync(path.join(config.datasets.uploadsDir, 'before'), { recursive: true });
    writeFileSync(path.join(config.datasets.uploadsDir, 'before', '__t__.mp3'), 'a'); // what "été.mp3" gave
    const r = await send('before', [['été.mp3', 'a']]);
    expect(kept('before')).toEqual({ '__t__.mp3': 'a' });
    expect(r.body.files[0].filename).toBe('__t__.mp3');
  });
});

describe('building a dataset of the same name again', () => {
  const file = path.join(config.datasets.dir, 'again.json');
  const read = (f = file) => JSON.parse(readFileSync(f, 'utf8'));
  const described = {
    id: 'abc', audio_path: song, filename: 'one.wav', caption: 'slow gospel', genre: 'gospel', lyrics: 'my words', raw_lyrics: '', formatted_lyrics: '',
    bpm: 72, keyscale: 'D major', timesignature: '4', duration: 60, language: 'fr', is_instrumental: false, custom_tag: 'old', labeled: true, prompt_override: 'genre',
  };
  beforeEach(() => {
    rmSync(`${file}.bak`, { force: true });
    writeFileSync(file, JSON.stringify({ metadata: { name: 'again', genre_ratio: 30 }, samples: [described] }));
  });

  it('keeps the songs already described, takes the new ones, and leaves a copy of the file before', async () => {
    await post('build-dataset', { datasetName: 'again', sourceDir: songs, customTag: 'new' });
    const { metadata, samples } = read();
    expect(samples).toHaveLength(2);
    expect(samples.find((s: { filename: string }) => s.filename === 'one.wav')).toEqual({ ...described, custom_tag: 'new' });
    expect(samples.find((s: { filename: string }) => s.filename === 'other.wav')).toMatchObject({ caption: '', labeled: false });
    expect(metadata).toMatchObject({ custom_tag: 'new', genre_ratio: 30, num_samples: 2 });
    expect(read(`${file}.bak`).samples).toEqual([described]);
  });

  it('the copy is not replaced by a dataset where nothing was written', async () => {
    writeFileSync(`${file}.bak`, 'the good one');
    writeFileSync(file, JSON.stringify({ metadata: {}, samples: [{ audio_path: song, filename: 'one.wav', caption: '', lyrics: '[Instrumental]', labeled: false }] }));
    await post('build-dataset', { datasetName: 'again', sourceDir: songs });
    expect(readFileSync(`${file}.bak`, 'utf8')).toBe('the good one');
  });

  it('a song of the same name in another folder is another song, unless it was only moved', async () => {
    const moved = path.join(root, 'moved');
    mkdirSync(moved, { recursive: true });
    writeFileSync(path.join(moved, 'one.wav'), 'audio');
    await post('build-dataset', { datasetName: 'again', sourceDir: moved }); // the first is still in its folder
    expect(read().samples[0].caption).toBe('');
    writeFileSync(file, JSON.stringify({ metadata: {}, samples: [{ ...described, audio_path: '/gone/one.wav' }] }));
    await post('build-dataset', { datasetName: 'again', sourceDir: moved });
    expect(read().samples[0]).toMatchObject({ caption: 'slow gospel', audio_path: path.join(moved, 'one.wav') });
  });

  it('asks the engine first for what it holds of this dataset and has not written', async () => {
    answers = { dataset: { ...loaded, path: './datasets/again.json' }, 'dataset/save': { status: '✅ Saved' }, 'dataset/load': loaded };
    await post('build-dataset', { datasetName: 'again', sourceDir: songs });
    expect(seen.map((s) => s.route)).toEqual(['dataset', 'dataset/save', 'dataset/load']);
    expect(seen[1].body).toEqual({ path: file, name: 'again' });
    seen.length = 0;
    answers = { dataset: { ...loaded, path: './datasets/another.json' }, 'dataset/load': loaded };
    await post('build-dataset', { datasetName: 'again', sourceDir: songs });
    expect(seen.map((s) => s.route)).toEqual(['dataset', 'dataset/load']);
  });

  it('a file that cannot be read is put aside, not lost', async () => {
    writeFileSync(file, '{ "samples": [ cut');
    expect((await post('build-dataset', { datasetName: 'again', sourceDir: songs })).status).toBe(200);
    expect(readFileSync(`${file}.bak`, 'utf8')).toBe('{ "samples": [ cut');
    expect(existsSync(file)).toBe(true);
  });
});

describe('a wrong request is told so, and does not reach the engine', () => {
  const ask = async (route: string, body?: object) => (await fetch(`${base}/${route}`, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).status;

  it.each([
    ['audio?path[]=a&path[]=b'], ['audio?file[x]=a'], ['lora-checkpoints?dir[]=a'],
    ['save-sample', { sampleIdx: 'x' }], ['save-sample', { sampleIdx: -1 }], ['save-sample', { sampleIdx: 0, caption: {} }],
    ['save-dataset', { datasetName: { a: 1 } }], ['save-dataset', { savePath: 5 }], ['load-tensors', { tensorDir: [] }],
    ['export', { loraOutputDir: 5 }], ['export', { exportPath: {} }],
  ])('%s %j', async (route, body?: object) => {
    expect(await ask(route, body)).toBe(400);
    expect(seen).toEqual([]);
  });

  it('a request the engine refuses is a 400 too; a trouble of the engine stays a 500', async () => {
    refused = 'bpm: must be a number';
    const r = await fetch(`${base}/save-sample`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sampleIdx: 0, bpm: 'fast' }) });
    expect([r.status, ((await r.json()) as { error: string }).error]).toEqual([400, refused]);
    refused = '';
    expect(await ask('save-sample', { sampleIdx: 0 })).toBe(500);
  });
});
