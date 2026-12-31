/**
 * The generation settings of the Create tab, described once.
 *
 * Each setting travels by up to four roads, and each road used to have its own hand-written list in CreatePanel:
 *   - server: saved on the server as the user changes it, and reloaded at the next visit (`'save'`: saved only;
 *     the model decides the value at load, see the model effect in CreatePanel);
 *   - song:   restored by "Reuse" from the parameters a song was made with (`'ifSet'`: only a non-empty string or a
 *     number above 0, so an "auto" value does not wipe the current one);
 *   - file:   read from a parameters JSON file, under the engine's snake_case name.
 * The lists had drifted apart: Reuse no longer restored the sampler, the DCW, the cover strength, the retake or the
 * flow-edit, all stored with the song. A setting is now added here, and the road it takes follows.
 *
 * The settings marked `model` are those the model effect sets (steps, guidance, ADG, shift, DCW switch, sampler,
 * scheduler): a song's values only make sense with its own model, so Reuse holds them back when another model is
 * loaded and asks whether to load the song's model.
 *
 * Output preferences are not restored by Reuse: they belong to the session, not to the song (the MP3 quality is saved
 * on the server, the fades are not saved at all). Lyrics, style, title, seed, model and task stay hand-written in CreatePanel: each needs
 * a side effect (random seed off, model defaults skipped, audio mode realigned).
 */

import { timeSignatureChoice } from '../services/timeSignature';

export type SettingKind = 'boolean' | 'number' | 'string';

export interface SettingSpec {
  kind: SettingKind;
  server?: true | 'save';
  song?: 'always' | 'ifSet';
  file?: string;
  /** Set by the model effect of CreatePanel whenever the model changes: a song's value only applies with its model. */
  model?: true;
  /** A closed setting: the only values it takes, those its menu offers. Anything else restored is left out. */
  values?: readonly (string | number)[];
  /** The value as the panel holds it; empty for a text it has no choice for, which is then left out. */
  tidy?: (text: string) => string;
  /** Held as comma-separated text but sent as a list (a song stores the list): a list of strings is joined back. */
  list?: true;
}

export const GENERATION_SETTINGS = {
  instrumental: { kind: 'boolean', server: true, file: 'instrumental' },
  vocalLanguage: { kind: 'string', server: true, song: 'ifSet', file: 'vocal_language' },
  vocalGender: { kind: 'string', server: true, song: 'ifSet', values: ['male', 'female', ''] },
  bpm: { kind: 'number', server: true, song: 'ifSet', file: 'bpm' },
  keyScale: { kind: 'string', server: true, song: 'ifSet', file: 'key_scale' },
  timeSignature: { kind: 'string', server: true, song: 'ifSet', file: 'time_signature', tidy: timeSignatureChoice },
  duration: { kind: 'number', server: true, song: 'ifSet', file: 'duration' },
  batchSize: { kind: 'number', server: true },
  bulkCount: { kind: 'number', server: true },
  guidanceScale: { kind: 'number', server: 'save', song: 'always', file: 'guidance_scale', model: true },
  thinking: { kind: 'boolean', server: true, song: 'always' },
  enhance: { kind: 'boolean', server: true, song: 'always' },
  getLrc: { kind: 'boolean', server: true },
  audioFormat: { kind: 'string', server: true, song: 'ifSet', file: 'audio_format', values: ['mp3', 'flac'] },
  inferenceSteps: { kind: 'number', server: 'save', song: 'ifSet', file: 'inference_steps', model: true },
  inferMethod: { kind: 'string', server: true, song: 'ifSet', file: 'infer_method', values: ['ode', 'sde'] },
  shift: { kind: 'number', server: true, song: 'always', file: 'shift', model: true },
  lmTemperature: { kind: 'number', server: true, song: 'always', file: 'lm_temperature' },
  lmCfgScale: { kind: 'number', server: true, song: 'always', file: 'lm_cfg_scale' },
  lmTopK: { kind: 'number', server: true, song: 'always', file: 'lm_top_k' },
  lmTopP: { kind: 'number', server: true, song: 'always', file: 'lm_top_p' },
  lmNegativePrompt: { kind: 'string', server: true, song: 'always', file: 'lm_negative_prompt' },
  useAdg: { kind: 'boolean', server: 'save', song: 'always', file: 'use_adg', model: true },
  samplerMode: {
    kind: 'string', server: true, song: 'always', file: 'sampler_mode', model: true,
    values: ['euler', 'heun', 'midpoint', 'a2s', 'pingpong', 'bogacki', 'rk4', 'dopri5', 'deis', 'ipndm'],
  },
  schedulerType: {
    kind: 'string', server: true, song: 'always', file: 'scheduler_type', model: true,
    values: ['linear', 'karras', 'cosine', 'beta', 'sway', 'logit_normal', 'laplace'],
  },
  dcwEnabled: { kind: 'boolean', server: true, song: 'always', file: 'dcw_enabled', model: true },
  dcwMode: { kind: 'string', server: true, song: 'always', file: 'dcw_mode', values: ['low', 'high', 'double', 'pix'] },
  dcwScaler: { kind: 'number', server: true, song: 'always', file: 'dcw_scaler' },
  dcwHighScaler: { kind: 'number', server: true, song: 'always', file: 'dcw_high_scaler' },
  dcwWavelet: {
    kind: 'string', server: true, song: 'always', file: 'dcw_wavelet', values: ['haar', 'db2', 'db4', 'sym4', 'sym8', 'coif2'],
  },
  // The retake switch follows the variance (on above 0): CreatePanel sets it with these two.
  retakeSeed: { kind: 'string', server: true, song: 'always', file: 'retake_seed' },
  retakeVariance: { kind: 'number', server: true, song: 'always', file: 'retake_variance' },
  flowEditMorph: { kind: 'boolean', server: true, song: 'always', file: 'flow_edit_morph' },
  flowEditSourceCaption: { kind: 'string', server: true, song: 'always', file: 'flow_edit_source_caption' },
  flowEditSourceLyrics: { kind: 'string', server: true, song: 'always', file: 'flow_edit_source_lyrics' },
  flowEditNMin: { kind: 'number', server: true, song: 'always', file: 'flow_edit_n_min' },
  flowEditNMax: { kind: 'number', server: true, song: 'always', file: 'flow_edit_n_max' },
  flowEditNAvg: { kind: 'number', server: true, song: 'always', file: 'flow_edit_n_avg' },
  audioCoverStrength: { kind: 'number', song: 'always', file: 'audio_cover_strength' },
  coverNoiseStrength: { kind: 'number', song: 'always', file: 'cover_noise_strength' },
  repaintStrength: { kind: 'number', song: 'always', file: 'repaint_strength' },
  mp3Bitrate: { kind: 'string', server: true, values: ['64k', '128k', '192k', '256k', '320k'] },
  mp3SampleRate: { kind: 'number', server: true, values: [44100, 48000] },
  // Guidance schedule, the language model's CoT and batch options, the track of a track task: sent with each
  // generation, so Reuse remakes the song with them. A file holds those the engine names (inference.py).
  cfgIntervalStart: { kind: 'number', song: 'always', file: 'cfg_interval_start' },
  cfgIntervalEnd: { kind: 'number', song: 'always', file: 'cfg_interval_end' },
  customTimesteps: { kind: 'string', song: 'always' },
  useCotMetas: { kind: 'boolean', song: 'always', file: 'use_cot_metas' },
  useCotCaption: { kind: 'boolean', song: 'always', file: 'use_cot_caption' },
  useCotLanguage: { kind: 'boolean', song: 'always', file: 'use_cot_language' },
  autogen: { kind: 'boolean', song: 'always' },
  constrainedDecodingDebug: { kind: 'boolean', song: 'always', file: 'constrained_decoding_debug' },
  allowLmBatch: { kind: 'boolean', song: 'always', file: 'allow_lm_batch' },
  lmBatchChunkSize: { kind: 'number', song: 'always', file: 'lm_batch_chunk_size' },
  isFormatCaption: { kind: 'boolean', song: 'always' },
  trackName: { kind: 'string', song: 'always' },
  completeTrackClasses: { kind: 'string', song: 'always', list: true },
  mixWithSource: { kind: 'boolean', song: 'always' },
  mixStemLevel: { kind: 'number', song: 'always' },
  // No road: the fades are a preference of the session, not of the song; the retake switch follows the retake
  // variance a song or a file gives (see applySettings in CreatePanel).
  fadeInDuration: { kind: 'number' },
  fadeOutDuration: { kind: 'number' },
  retakeEnabled: { kind: 'boolean' },
} as const satisfies Record<string, SettingSpec>;

export type SettingKey = keyof typeof GENERATION_SETTINGS;
export type SettingValues = Record<SettingKey, unknown>;

/** The value of each setting, as the Create tab holds it. */
export interface GenerationSettings {
  instrumental: boolean;
  vocalLanguage: string;
  vocalGender: 'male' | 'female' | '';
  bpm: number;
  keyScale: string;
  timeSignature: string;
  duration: number;
  batchSize: number;
  bulkCount: number;
  guidanceScale: number;
  thinking: boolean;
  enhance: boolean;
  getLrc: boolean;
  audioFormat: 'mp3' | 'flac';
  inferenceSteps: number;
  inferMethod: 'ode' | 'sde';
  shift: number;
  lmTemperature: number;
  lmCfgScale: number;
  lmTopK: number;
  lmTopP: number;
  lmNegativePrompt: string;
  useAdg: boolean;
  samplerMode: string;
  schedulerType: string;
  dcwEnabled: boolean;
  dcwMode: 'low' | 'high' | 'double' | 'pix';
  dcwScaler: number;
  dcwHighScaler: number;
  dcwWavelet: string;
  retakeSeed: string;
  retakeVariance: number;
  flowEditMorph: boolean;
  flowEditSourceCaption: string;
  flowEditSourceLyrics: string;
  flowEditNMin: number;
  flowEditNMax: number;
  flowEditNAvg: number;
  audioCoverStrength: number;
  coverNoiseStrength: number;
  repaintStrength: number;
  mp3Bitrate: string;
  mp3SampleRate: number;
  cfgIntervalStart: number;
  cfgIntervalEnd: number;
  customTimesteps: string;
  useCotMetas: boolean;
  useCotCaption: boolean;
  useCotLanguage: boolean;
  autogen: boolean;
  constrainedDecodingDebug: boolean;
  allowLmBatch: boolean;
  lmBatchChunkSize: number;
  isFormatCaption: boolean;
  trackName: string;
  completeTrackClasses: string;
  mixWithSource: boolean;
  mixStemLevel: number;
  fadeInDuration: number;
  fadeOutDuration: number;
  retakeEnabled: boolean;
}

// The interface and the table must name the same settings: each line fails to compile when one has a key the other lacks.
type _EveryKeyHasAType = Record<SettingKey, unknown> extends Record<keyof GenerationSettings, unknown> ? true : never;
type _EveryTypeHasAKey = Record<keyof GenerationSettings, unknown> extends Record<SettingKey, unknown> ? true : never;
export const SETTINGS_TABLE_MATCHES_TYPES: [_EveryKeyHasAType, _EveryTypeHasAKey] = [true, true];

// A closed setting's list and its type must agree both ways (a plain string or number type takes any list).
type _ValuesFit<K extends SettingKey> = (typeof GENERATION_SETTINGS)[K] extends { values: readonly (infer V)[] }
  ? ([V] extends [GenerationSettings[K]] ? (string extends GenerationSettings[K] ? true : number extends GenerationSettings[K] ? true
    : [GenerationSettings[K]] extends [V] ? true : false) : false)
  : true;
type _AllValuesFit = { [K in SettingKey]: _ValuesFit<K> }[SettingKey];
export const SETTING_VALUES_MATCH_TYPES: _AllValuesFit extends true ? true : never = true;

/** The values before anything is restored: the server's, a song's or the model's (the model effect sets the steps,
 *  guidance, shift, DCW and sampler as soon as a model is chosen). */
export const DEFAULT_GENERATION_SETTINGS: GenerationSettings = {
  instrumental: false,
  vocalLanguage: 'en',
  vocalGender: '',
  bpm: 0,
  keyScale: '',
  timeSignature: '',
  duration: -1,
  batchSize: 1,
  bulkCount: 1,
  guidanceScale: 9.0,
  thinking: false, // off by default: not every card has room for the language model
  enhance: false,
  getLrc: false,
  audioFormat: 'mp3',
  inferenceSteps: 12,
  inferMethod: 'ode',
  shift: 3.0,
  lmTemperature: 0.8,
  lmCfgScale: 2.2,
  lmTopK: 0,
  lmTopP: 0.92,
  lmNegativePrompt: 'NO USER INPUT',
  useAdg: false,
  samplerMode: 'euler',
  schedulerType: 'linear',
  // DCW (Differential Correction in Wavelet domain): replaced at once by the model effect (on for a Turbo only).
  dcwEnabled: true,
  dcwMode: 'double',
  dcwScaler: 0.05,
  dcwHighScaler: 0.02,
  dcwWavelet: 'haar',
  retakeSeed: '-1',
  retakeVariance: 0.0,
  // Flow-edit (#1156): morphs the source toward the target prompt and lyrics (text2music and cover tasks only).
  flowEditMorph: false,
  flowEditSourceCaption: '',
  flowEditSourceLyrics: '',
  flowEditNMin: 0.0,
  flowEditNMax: 1.0,
  flowEditNAvg: 1,
  // The values of the Inspiration audio mode (AUDIO_MODE_DEFAULTS in useAudioSource.ts): it is the panel's first mode, and
  // changeAudioMode only runs on a change of mode, so a first Inspiration must start from them.
  audioCoverStrength: 0.40,
  coverNoiseStrength: 0,
  repaintStrength: 0.5,
  mp3Bitrate: '128k',
  mp3SampleRate: 48000,
  cfgIntervalStart: 0.0,
  cfgIntervalEnd: 1.0,
  customTimesteps: '',
  useCotMetas: true,
  useCotCaption: true,
  useCotLanguage: true,
  autogen: false,
  constrainedDecodingDebug: false,
  allowLmBatch: true,
  lmBatchChunkSize: 8,
  isFormatCaption: false,
  trackName: '',
  completeTrackClasses: '',
  // Lego / Complete: the engine renders only the new track; the server also makes a mix with the source.
  mixWithSource: false,
  mixStemLevel: 80,
  fadeInDuration: 0.0,
  fadeOutDuration: 0.0,
  // Retake: an explicit switch folds the whole panel (a variance of 0 used to grey the seed field without a word).
  retakeEnabled: false,
};

const KEYS = Object.keys(GENERATION_SETTINGS) as SettingKey[];
const spec = (key: SettingKey): SettingSpec => GENERATION_SETTINGS[key];

/** The value as its kind, or undefined when it is missing, of the wrong kind or, for a closed setting, not one of its
 *  values (the setting is then left as it is). A number may come as a numeric string and a string as a number (a
 *  file may hold `"retake_seed": -1`), but a boolean is never a number (`true` is not 1) and an object never a string
 *  (a list only for a `list` setting). */
function read({ kind, values, list, tidy }: SettingSpec, raw: unknown): unknown {
  let value: unknown;
  if (kind === 'boolean') value = typeof raw === 'boolean' ? raw : undefined;
  else if (kind === 'number') {
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    value = Number.isFinite(n) ? n : undefined;
  } else {
    value = typeof raw === 'string' ? raw : typeof raw === 'number' && Number.isFinite(raw) ? String(raw)
      : list && Array.isArray(raw) && raw.every((item) => typeof item === 'string') ? raw.join(', ') : undefined;
  }
  if (tidy && typeof value === 'string' && value) value = tidy(value) || undefined;
  if (value !== undefined && values && !values.includes(value as string | number)) return undefined;
  return value;
}

/** Splits restored settings into those that belong to the model (see SettingSpec.model) and the others. */
export function splitModelSettings(values: Partial<SettingValues>): { general: Partial<SettingValues>; model: Partial<SettingValues> } {
  const general: Partial<SettingValues> = {};
  const model: Partial<SettingValues> = {};
  for (const key of Object.keys(values) as SettingKey[]) {
    if (spec(key).model) model[key] = values[key];
    else general[key] = values[key];
  }
  return { general, model };
}

/** The settings saved on the server as the user changes them. */
export function settingsForServer(values: SettingValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of KEYS) if (spec(key).server) out[key] = values[key];
  return out;
}

/** The settings to restore from what the server kept (already passed through withoutModelSettings). */
export function settingsFromServer(saved: Record<string, unknown>): Partial<SettingValues> {
  const out: Partial<SettingValues> = {};
  for (const key of KEYS) {
    if (spec(key).server !== true) continue;
    // "3/4": put there by "Enhance", never by the menu, which showed "Auto" while every song was sent it.
    if (key === 'timeSignature' && String(saved[key]).includes('/')) continue;
    const value = read(spec(key), saved[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** The settings "Reuse" restores from the parameters a song was made with. */
export function settingsFromSong(params: Record<string, unknown>): Partial<SettingValues> {
  const out: Partial<SettingValues> = {};
  for (const key of KEYS) {
    const mode = spec(key).song;
    if (!mode) continue;
    const value = read(spec(key), params[key]);
    if (value === undefined) continue;
    if (mode === 'ifSet' && (value === '' || (typeof value === 'number' && value <= 0))) continue;
    out[key] = value;
  }
  return out;
}

/** The settings read from a parameters JSON file (the engine's snake_case names). */
export function settingsFromFile(data: Record<string, unknown>): Partial<SettingValues> {
  const out: Partial<SettingValues> = {};
  for (const key of KEYS) {
    const name = spec(key).file;
    if (!name) continue;
    const value = read(spec(key), data[name]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}
