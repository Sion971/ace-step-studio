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
 * Output preferences (MP3 quality, fades) are saved on the server but not restored by Reuse: they belong to the
 * session, not to the song. Lyrics, style, title, seed, model and task stay hand-written in CreatePanel: each needs
 * a side effect (random seed off, model defaults skipped, audio mode realigned).
 */

export type SettingKind = 'boolean' | 'number' | 'string';

export interface SettingSpec {
  kind: SettingKind;
  server?: true | 'save';
  song?: 'always' | 'ifSet';
  file?: string;
}

export const GENERATION_SETTINGS = {
  instrumental: { kind: 'boolean', server: true, file: 'instrumental' },
  vocalLanguage: { kind: 'string', server: true, song: 'ifSet', file: 'vocal_language' },
  vocalGender: { kind: 'string', server: true, song: 'ifSet' },
  bpm: { kind: 'number', server: true, song: 'ifSet', file: 'bpm' },
  keyScale: { kind: 'string', server: true, song: 'ifSet', file: 'key_scale' },
  timeSignature: { kind: 'string', server: true, song: 'ifSet', file: 'time_signature' },
  duration: { kind: 'number', server: true, song: 'ifSet', file: 'duration' },
  batchSize: { kind: 'number', server: true },
  bulkCount: { kind: 'number', server: true },
  guidanceScale: { kind: 'number', server: 'save', song: 'always', file: 'guidance_scale' },
  thinking: { kind: 'boolean', server: true, song: 'always' },
  enhance: { kind: 'boolean', server: true, song: 'always' },
  getLrc: { kind: 'boolean', server: true },
  audioFormat: { kind: 'string', server: true, song: 'ifSet', file: 'audio_format' },
  inferenceSteps: { kind: 'number', server: 'save', song: 'ifSet', file: 'inference_steps' },
  inferMethod: { kind: 'string', server: true, song: 'ifSet', file: 'infer_method' },
  shift: { kind: 'number', server: true, song: 'always', file: 'shift' },
  lmTemperature: { kind: 'number', server: true, song: 'always', file: 'lm_temperature' },
  lmCfgScale: { kind: 'number', server: true, song: 'always', file: 'lm_cfg_scale' },
  lmTopK: { kind: 'number', server: true, song: 'always', file: 'lm_top_k' },
  lmTopP: { kind: 'number', server: true, song: 'always', file: 'lm_top_p' },
  lmNegativePrompt: { kind: 'string', server: true, song: 'always', file: 'lm_negative_prompt' },
  useAdg: { kind: 'boolean', server: 'save', song: 'always', file: 'use_adg' },
  samplerMode: { kind: 'string', server: true, song: 'always', file: 'sampler_mode' },
  schedulerType: { kind: 'string', server: true, song: 'always', file: 'scheduler_type' },
  dcwEnabled: { kind: 'boolean', server: true, song: 'always', file: 'dcw_enabled' },
  dcwMode: { kind: 'string', server: true, song: 'always', file: 'dcw_mode' },
  dcwScaler: { kind: 'number', server: true, song: 'always', file: 'dcw_scaler' },
  dcwHighScaler: { kind: 'number', server: true, song: 'always', file: 'dcw_high_scaler' },
  dcwWavelet: { kind: 'string', server: true, song: 'always', file: 'dcw_wavelet' },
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
  mp3Bitrate: { kind: 'string', server: true },
  mp3SampleRate: { kind: 'number', server: true },
} as const satisfies Record<string, SettingSpec>;

export type SettingKey = keyof typeof GENERATION_SETTINGS;
export type SettingValues = Record<SettingKey, unknown>;

const KEYS = Object.keys(GENERATION_SETTINGS) as SettingKey[];
const spec = (key: SettingKey): SettingSpec => GENERATION_SETTINGS[key];

/** The value as its kind, or undefined when it is missing or of the wrong kind (the setting is then left as it is). */
function read(kind: SettingKind, raw: unknown): unknown {
  if (raw === undefined || raw === null) return undefined;
  if (kind === 'boolean') return typeof raw === 'boolean' ? raw : undefined;
  if (kind === 'number') {
    const n = Number(raw);
    return raw !== '' && Number.isFinite(n) ? n : undefined;
  }
  return String(raw);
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
    const value = read(spec(key).kind, saved[key]);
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
    const value = read(spec(key).kind, params[key]);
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
    const value = read(spec(key).kind, data[name]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}
