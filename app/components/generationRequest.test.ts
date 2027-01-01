// The request a generation sends to the server, built from what the Create panel hands over (buildGenerationPayload).
// generateApi.startGeneration sends only the fields listed in buildGenerationRequest: a field the panel sets but the
// list forgets is dropped without a word. The last case reads every field of a real panel payload.
import { describe, expect, it } from 'vitest';
import { buildGenerationRequest } from './generationRequest';
import { buildGenerationPayload, songFields, type PayloadState } from './generationPayload';
import { DEFAULT_GENERATION_SETTINGS } from '../utils/generationSettings';
import type { GenerationParams } from '../types';

describe('buildGenerationRequest: what is sent', () => {
  const params = { customMode: true, style: 'lofi', lyrics: '', inferenceSteps: 8, seed: 42, thinking: false, _tempId: 'temp_1' } as GenerationParams;

  it('sends what the panel set and the workspace open at the click; a length of 0 or less means "let the engine pick"', () => {
    expect(buildGenerationRequest({ ...params, duration: 95 }, 'w1')).toMatchObject({ style: 'lofi', inferenceSteps: 8, seed: 42, thinking: false, duration: 95, workspaceId: 'w1' });
    const r = buildGenerationRequest({ ...params, duration: -1 }, undefined);
    expect([r.duration, r.workspaceId]).toEqual([undefined, undefined]);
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
    const panel = buildGenerationPayload(state, fields, { index: 0, count: 1, seed: 7 });
    const sent = buildGenerationRequest(panel, 'w1');
    const dropped = Object.keys(panel).filter(k => (panel as any)[k] !== undefined && !(k in sent));
    expect(dropped).toEqual([]);
  });
});
