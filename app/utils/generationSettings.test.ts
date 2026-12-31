import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GENERATION_SETTINGS,
  GENERATION_SETTINGS,
  settingsForServer,
  settingsFromFile,
  settingsFromServer,
  settingsFromSong,
  type SettingKey,
  type SettingValues,
} from './generationSettings';

const KEYS = Object.keys(GENERATION_SETTINGS) as SettingKey[];

const valuesOf = (key: SettingKey) => (GENERATION_SETTINGS[key] as { values?: readonly (string | number)[] }).values;

/** A value of the right kind for each setting, different from its default so a dropped one shows (for a closed
 *  setting, one of its values). */
function sampleValues(): SettingValues {
  const out = {} as SettingValues;
  KEYS.forEach((key, i) => {
    const kind = GENERATION_SETTINGS[key].kind;
    const closed = valuesOf(key);
    out[key] = closed ? closed.find((v) => v !== DEFAULT_GENERATION_SETTINGS[key])
      : kind === 'boolean' ? i % 2 === 0 : kind === 'number' ? 100 + i : key === 'timeSignature' ? '3' : `value-${key}`;
  });
  return out;
}

describe('generation settings: one table, every road', () => {
  it('reloads from the server every setting it saves, except those the model decides', () => {
    const values = sampleValues();
    const saved = settingsForServer(values);
    const restored = settingsFromServer(JSON.parse(JSON.stringify(saved)));
    for (const key of KEYS) {
      const road = GENERATION_SETTINGS[key] as { server?: true | 'save' };
      if (road.server) expect(saved[key], key).toEqual(values[key]);
      else expect(saved, key).not.toHaveProperty(key);
      if (road.server === true) expect(restored[key], key).toEqual(values[key]);
      else expect(restored, key).not.toHaveProperty(key);
    }
    // The model sets these at load (see CreatePanel's model effect), whatever the last session used.
    expect(restored).not.toHaveProperty('guidanceScale');
    expect(restored).not.toHaveProperty('inferenceSteps');
    expect(restored).not.toHaveProperty('useAdg');
  });

  it('Reuse restores everything a song was made with, the sampler, DCW, cover, retake and flow-edit included', () => {
    const values = sampleValues();
    const restored = settingsFromSong(values);
    for (const key of KEYS) {
      const road = GENERATION_SETTINGS[key] as { song?: string };
      if (road.song) expect(restored[key], key).toEqual(values[key]);
      else expect(restored, key).not.toHaveProperty(key);
    }
    for (const key of ['samplerMode', 'schedulerType', 'dcwEnabled', 'dcwMode', 'dcwScaler', 'audioCoverStrength',
      'coverNoiseStrength', 'retakeSeed', 'retakeVariance', 'flowEditMorph', 'flowEditNMin', 'repaintStrength'] as const) {
      expect(restored, key).toHaveProperty(key);
    }
  });

  it('Reuse keeps the session\'s output preferences (MP3 quality) and the settings the song did not carry', () => {
    const restored = settingsFromSong({ mp3Bitrate: '320k', mp3SampleRate: 44100, batchSize: 4, bulkCount: 3, bpm: 120 });
    expect(restored).toEqual({ bpm: 120 });
  });

  it('Reuse leaves a setting alone when the song kept it on "auto"', () => {
    const restored = settingsFromSong({ bpm: 0, duration: -1, keyScale: '', vocalLanguage: '', inferenceSteps: 0, shift: 0 });
    expect(restored).toEqual({ shift: 0 });
  });

  it('reads what a song stored as it was sent: the retake seed is sent as a number', () => {
    expect(settingsFromSong({ retakeSeed: -1, retakeVariance: 0 })).toEqual({ retakeSeed: '-1', retakeVariance: 0 });
  });

  it('skips a missing value or one of the wrong kind instead of setting it', () => {
    const restored = settingsFromSong({ thinking: 'yes', bpm: 'fast', shift: null, dcwScaler: undefined });
    expect(restored).toEqual({});
  });

  it('reads every setting a parameters file can carry, under the engine\'s names', () => {
    const data: Record<string, unknown> = {};
    const values = sampleValues();
    for (const key of KEYS) {
      const name = (GENERATION_SETTINGS[key] as { file?: string }).file;
      if (name) data[name] = values[key];
    }
    const restored = settingsFromFile(data);
    for (const key of KEYS) {
      const name = (GENERATION_SETTINGS[key] as { file?: string }).file;
      if (name) expect(restored[key], key).toEqual(values[key]);
      else expect(restored, key).not.toHaveProperty(key);
    }
  });

  it('a number is not a boolean, and a string not an object', () => {
    expect(settingsFromFile({ bpm: true, duration: false, shift: '', lm_temperature: '  ', key_scale: { a: 1 }, vocal_language: ['fr'] }))
      .toEqual({});
    // A number written as text is still a number.
    expect(settingsFromFile({ bpm: '120', shift: ' 2.5 ' })).toEqual({ bpm: 120, shift: 2.5 });
  });

  it('a closed setting only takes one of its values, by every road', () => {
    const wrong = { dcw_mode: 'foo', audio_format: 'wav', infer_method: 'ODE', sampler_mode: 'ddim', scheduler_type: '',
      dcw_wavelet: 'db3' };
    expect(settingsFromFile(wrong)).toEqual({});
    expect(settingsFromFile({ ...wrong, dcw_mode: 'pix', sampler_mode: 'heun' })).toEqual({ dcwMode: 'pix', samplerMode: 'heun' });
    expect(settingsFromSong({ dcwMode: 'foo', vocalGender: 'other', audioFormat: 'flac' })).toEqual({ audioFormat: 'flac' });
    expect(settingsFromServer({ mp3Bitrate: '100k', mp3SampleRate: 22050, vocalGender: 'female' })).toEqual({ vocalGender: 'female' });
    expect(settingsFromServer({ mp3SampleRate: '44100' })).toEqual({ mp3SampleRate: 44100 });
  });

  it('writes the time signature as the menu does, and forgets the hidden one an earlier version saved', () => {
    expect(settingsFromSong({ timeSignature: '3/4' })).toEqual({ timeSignature: '3' });
    expect(settingsFromSong({ timeSignature: '6/4' })).toEqual({ timeSignature: '6' }); // a 6/8 as it was sent
    expect(settingsFromFile({ time_signature: '6/8' })).toEqual({ timeSignature: '6' });
    expect(settingsFromFile({ time_signature: 4 })).toEqual({ timeSignature: '4' });
    expect(settingsFromFile({ time_signature: '7/8' })).toEqual({});
    // Shown as "Auto" and sent with every song: nobody chose it.
    expect(settingsFromServer({ timeSignature: '3/4' })).toEqual({});
    expect(settingsFromServer({ timeSignature: '3' })).toEqual({ timeSignature: '3' });
    expect(settingsFromServer({ timeSignature: '' })).toEqual({ timeSignature: '' });
  });

  it('gives every setting at least one road, but the session\'s fades and the retake switch', () => {
    // The fades belong to the session; the retake switch follows the variance (applySettings in CreatePanel).
    const noRoad = ['fadeInDuration', 'fadeOutDuration', 'retakeEnabled'];
    for (const key of KEYS) {
      const road = GENERATION_SETTINGS[key] as { server?: unknown; song?: unknown; file?: unknown };
      expect(Boolean(road.server || road.song || road.file), key).toBe(!noRoad.includes(key));
    }
  });

  it('Reuse remakes the song with its guidance schedule, CoT options and track, not with the session\'s fades', () => {
    const restored = settingsFromSong({
      cfgIntervalStart: 0.1, cfgIntervalEnd: 0.9, customTimesteps: '0.9,0.5,0', useCotMetas: false, useCotCaption: false,
      useCotLanguage: false, autogen: true, constrainedDecodingDebug: true, allowLmBatch: false,
      lmBatchChunkSize: 4, isFormatCaption: true, trackName: 'drums', completeTrackClasses: ['bass', 'keys'],
      mixWithSource: true, mixStemLevel: 60, fadeInDuration: 2, fadeOutDuration: 3, retakeEnabled: true,
    });
    expect(restored).toEqual({
      cfgIntervalStart: 0.1, cfgIntervalEnd: 0.9, customTimesteps: '0.9,0.5,0', useCotMetas: false, useCotCaption: false,
      useCotLanguage: false, autogen: true, constrainedDecodingDebug: true, allowLmBatch: false,
      lmBatchChunkSize: 4, isFormatCaption: true, trackName: 'drums', completeTrackClasses: 'bass, keys',
      mixWithSource: true, mixStemLevel: 60,
    });
    // The classes are sent as a list (generationPayload.ts); only a list of strings is joined back.
    expect(settingsFromSong({ completeTrackClasses: ['bass', 3] })).toEqual({});
    expect(settingsFromSong({ trackName: ['drums'] })).toEqual({});
    // A song made before these were sent keeps the current values.
    expect(settingsFromSong({})).toEqual({});
  });

  it('a parameters file gives the guidance schedule and the LM options under the engine\'s names', () => {
    expect(settingsFromFile({ cfg_interval_start: 0.2, cfg_interval_end: 0.8, use_cot_metas: false, use_cot_caption: false,
      use_cot_language: false, allow_lm_batch: false, lm_batch_chunk_size: 2, constrained_decoding_debug: true,
      fade_in_duration: 4 })).toEqual({
      cfgIntervalStart: 0.2, cfgIntervalEnd: 0.8, useCotMetas: false, useCotCaption: false, useCotLanguage: false,
      allowLmBatch: false, lmBatchChunkSize: 2, constrainedDecodingDebug: true,
    });
  });
});

describe('the defaults', () => {
  it('give one value for each setting of the table, of the kind the table says', () => {
    expect(Object.keys(DEFAULT_GENERATION_SETTINGS).sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) expect(typeof DEFAULT_GENERATION_SETTINGS[key], key).toBe(GENERATION_SETTINGS[key].kind);
  });

  it('of a closed setting is one of its values', () => {
    for (const key of KEYS) {
      const closed = valuesOf(key);
      if (closed) expect(closed, key).toContain(DEFAULT_GENERATION_SETTINGS[key]);
    }
  });
});
