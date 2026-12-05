// The request a generation sends to the server, built from what the Create panel hands over (buildGenerationPayload).
// generateApi.startGeneration sends only the fields listed in buildGenerationRequest: a field the panel sets but the
// list forgets is dropped without a word. The last case reads every field of a real panel payload.
import { describe, expect, it } from 'vitest';
import { buildGenerationRequest, enrichFromSample, type LocalSampleReply } from './generationRequest';
import { buildGenerationPayload, songFields, type PayloadState } from './generationPayload';
import { DEFAULT_GENERATION_SETTINGS } from '../utils/generationSettings';
import type { GenerationParams } from '../types';

const SIMPLE: GenerationParams = { customMode: false, songDescription: 'a calm lofi beat', vocalLanguage: 'fr', instrumental: false, style: '', lyrics: '' } as GenerationParams;
const SAMPLE: LocalSampleReply = {
  caption: 'lofi beat, mellow keys', lyrics: '[Verse]\nla nuit', bpm: 84, duration: 95, keyScale: 'A minor',
  vocalLanguage: 'en', timeSignature: '4', instrumental: false, status: 'ok',
};

describe('enrichFromSample: the Simple view, written out by the engine\'s language model', () => {
  it('turns the description into a custom song with the model\'s style, words and metadata', () => {
    expect(enrichFromSample(SIMPLE, SAMPLE)).toMatchObject({
      customMode: true, style: 'lofi beat, mellow keys', lyrics: '[Verse]\nla nuit', instrumental: false,
      vocalLanguage: 'en', bpm: 84, duration: 95, keyScale: 'A minor', timeSignature: '4', thinking: true, isFormatCaption: true,
      songDescription: 'a calm lofi beat',
    });
  });

  it('leaves to the engine what the model did not give: no tempo, length, key or time; the language asked', () => {
    const e = enrichFromSample(SIMPLE, { ...SAMPLE, lyrics: '', bpm: 0, duration: 0, keyScale: '', timeSignature: '', vocalLanguage: '' });
    expect(e).toMatchObject({ lyrics: '', vocalLanguage: 'fr' });
    expect([e.bpm, e.duration, e.keyScale, e.timeSignature]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('buildGenerationRequest: what is sent', () => {
  const params = { ...SIMPLE, inferenceSteps: 8, seed: 42, thinking: false, isFormatCaption: false, _tempId: 'temp_1' } as GenerationParams;

  it('sends the song as enriched, the settings as asked, the card and the workspace open at the click', () => {
    const r = buildGenerationRequest(params, enrichFromSample(params, SAMPLE), 'w1');
    expect(r).toMatchObject({
      customMode: true, style: 'lofi beat, mellow keys', songDescription: 'a calm lofi beat', bpm: 84,
      inferenceSteps: 8, seed: 42, thinking: true, isFormatCaption: true, _tempId: 'temp_1', workspaceId: 'w1',
    });
  });

  it('without enrichment, keeps the panel\'s own thinking and caption flags; a length of 0 or less means "let the engine pick"', () => {
    const r = buildGenerationRequest({ ...params, duration: -1 }, { ...params, duration: -1 }, undefined);
    expect(r).toMatchObject({ customMode: false, thinking: false, isFormatCaption: false });
    expect(r.duration).toBeUndefined();
    expect(r.workspaceId).toBeUndefined();
  });

  it('every field the Create panel sets reaches the request', () => {
    const state: PayloadState = {
      ...DEFAULT_GENERATION_SETTINGS,
      selectedModel: 'acestep-v15-xl-turbo-bf16', turboActive: true, activeLmModel: 'acestep-5Hz-lm-1.7B',
      lmBackend: 'pt', lmModel: 'acestep-5Hz-lm-1.7B', openrouterModel: 'some/model', useAiCover: true, songDescription: 'x',
      randomSeed: false, referenceAudioUrl: '/r.mp3', sourceAudioUrl: '/s.mp3', referenceAudioTitle: 'r', sourceAudioTitle: 's',
      sourceDuration: 60, audioCodes: 'codes', audioMode: 'cover', taskType: 'cover', outpaint: null,
      repaintingStart: 1, repaintingEnd: 2, loraLoaded: true,
    };
    const fields = songFields({ style: 'pop', lyrics: '[Verse]\nla', title: 'T' }, state, null,
      { style: '', lyrics: '', title: '', bpm: 0, keyScale: '', timeSignature: '', duration: -1 });
    const panel = { ...buildGenerationPayload(state, fields, { index: 0, count: 1, seed: 7 }), _tempId: 'temp_1' };
    const sent = buildGenerationRequest(panel, panel, 'w1');
    const dropped = Object.keys(panel).filter(k => (panel as any)[k] !== undefined && !(k in sent));
    expect(dropped).toEqual([]);
  });
});
