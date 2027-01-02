/**
 * The training dataset, held by the engine (acestep/studio_api/dataset.py): loaded, edited, labelled, saved and preprocessed
 * through its JSON routes, with the names the interface uses.
 *
 * They replace nine calls to the engine page, whose results were read by position (21 values for a load) and whose dataset
 * lived in a browser session: a model change opened another one, and the labels not saved yet were lost.
 */
import { config } from '../config/index.js';
import { runEngineTask } from './engine-task.js';
import { callEngine } from './engine-service.js';
import type { DatasetSettings } from './dataset-settings.js';
import { allowPreviewSong } from './training-audio-path.js';

interface EngineSample {
  audio: string | null;
  filename: string;
  caption: string;
  genre: string;
  prompt_override: string;
  lyrics: string;
  bpm: number | null;
  key_scale: string;
  time_signature: string;
  duration: number;
  language: string;
  instrumental: boolean;
  raw_lyrics: string;
}

export interface DatasetTable { headers: string[]; data: unknown[][] }
export interface DatasetAnswer { status: string; table: DatasetTable }

interface EngineLoad extends DatasetAnswer {
  count: number;
  sample: EngineSample;
  settings: { name: string; custom_tag: string; tag_position: string; all_instrumental: boolean; genre_ratio: number } | null;
}

/** A sample as the interface reads it; its song may then be played (GET /api/training/audio). */
function shownSample(s: EngineSample) {
  if (s.audio) allowPreviewSong(s.audio);
  return {
    audio: s.audio, filename: s.filename, caption: s.caption, genre: s.genre, promptOverride: s.prompt_override, lyrics: s.lyrics,
    bpm: s.bpm, key: s.key_scale, timeSignature: s.time_signature, duration: s.duration, language: s.language,
    instrumental: s.instrumental, rawLyrics: s.raw_lyrics,
  };
}

/** Loads a dataset file. A refusal is a status ("❌ …") with no sample counted and no settings. */
export const loadDataset = async (path: string) => shownDataset(await callEngine<EngineLoad>('/v1/studio/dataset/load', { path }));

/** The dataset the engine holds, its changes not saved included. No sample counted: there is none. */
export async function currentDataset() {
  const held = await callEngine<EngineLoad & { path: string; unsaved?: boolean }>('/v1/studio/dataset');
  return { ...shownDataset(held), datasetPath: held.path, unsaved: held.unsaved === true };
}

function shownDataset({ status, table, count, sample, settings }: EngineLoad) {
  return {
    status, dataframe: table, sampleCount: count,
    sample: { index: 0, ...shownSample(sample) },
    settings: settings ? {
      datasetName: settings.name, customTag: settings.custom_tag, tagPosition: settings.tag_position,
      allInstrumental: settings.all_instrumental, genreRatio: settings.genre_ratio,
    } : undefined,
  };
}

export const datasetSample = async (index: number) =>
  shownSample(await callEngine<EngineSample>(`/v1/studio/dataset/samples/${index}`));

/** Writes the fields of a sample in the dataset the engine holds; saveDataset writes the file. */
export const editDatasetSample = (index: number, fields: Omit<EngineSample, 'audio' | 'filename' | 'duration' | 'raw_lyrics'>) =>
  callEngine<DatasetAnswer>('/v1/studio/dataset/edit', { index, ...fields });

export const applyDatasetSettings = (s: DatasetSettings) => callEngine<{ ok: boolean }>('/v1/studio/dataset/settings', {
  custom_tag: s.customTag, tag_position: s.tagPosition, all_instrumental: s.allInstrumental, genre_ratio: s.genreRatio,
});

export const saveDataset = async (path: string, name: string) =>
  (await callEngine<{ status: string }>('/v1/studio/dataset/save', { path, name })).status;

export const describeTensors = async (path: string) =>
  (await callEngine<{ status: string }>('/v1/studio/dataset/tensors', { path })).status;

export const labelDataset = (o: { skipMetas: boolean; formatLyrics: boolean; transcribeLyrics: boolean; onlyUnlabeled: boolean }) =>
  runEngineTask<DatasetAnswer>('/v1/studio/dataset/label', {
    skip_metas: o.skipMetas, format_lyrics: o.formatLyrics, transcribe_lyrics: o.transcribeLyrics, only_unlabeled: o.onlyUnlabeled,
  }, { apiUrl: config.acestep.apiUrl, what: 'labelling' });

/** Makes the training tensors of a dataset file; returns the engine's status, and the songs to tell about (_told in acestep/studio_api/dataset.py). */
export const preprocessDataset = (path: string, outputDir: string, mode: 'LoRA' | 'LoKr') =>
  runEngineTask<{ status: string; left_out?: string[]; cut?: string[]; undescribed?: string[]; no_language?: string[]; wordless?: string[] }>('/v1/studio/dataset/preprocess', { path, output_dir: outputDir, mode },
    { apiUrl: config.acestep.apiUrl, what: 'preprocessing' });
