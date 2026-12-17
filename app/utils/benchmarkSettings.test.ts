// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { benchmarkSettings } from './benchmarkSettings';

describe('the settings a benchmark uses for a model', () => {
  it('turbo: 8 steps, guidance 0, shift 3, no ADG, DCW, euler and linear (as the Create panel starts it)', () => {
    expect(benchmarkSettings('acestep-v15-xl-turbo-bf16', true)).toEqual({
      inferenceSteps: 8, guidanceScale: 0, shift: 3, useAdg: false, dcwEnabled: true, samplerMode: 'euler', schedulerType: 'linear',
      thinking: true, lmTemperature: 0.8, lmCfgScale: 2.2, lmTopK: 0, lmTopP: 0.92, lmNegativePrompt: 'NO USER INPUT',
    });
  });

  it('a merge: the steps and guidance judged best for it, shift 1, ADG, no DCW', () => {
    expect(benchmarkSettings('acestep-v15-xl-merge-sft-turbo', true)).toMatchObject({
      inferenceSteps: 20, guidanceScale: 5, shift: 1, useAdg: true, dcwEnabled: false, thinking: true,
    });
  });

  it('a base model or an unknown one: 50 steps and the base guidance', () => {
    expect(benchmarkSettings('my-finetune', true)).toMatchObject({ inferenceSteps: 50, guidanceScale: 7, shift: 1, useAdg: true });
  });

  it('without a language model loaded, thinking is off (as the Create panel sends it)', () => {
    expect(benchmarkSettings('acestep-v15-turbo', false).thinking).toBe(false);
  });
});

describe('the settings a benchmark uses: those the Create panel holds now', () => {
  // The Create panel saves its settings on the server a second after each change (settingsApi): a benchmark reads them.
  const saved = {
    inferenceSteps: 20, guidanceScale: 3, shift: 2, useAdg: false, dcwEnabled: true, samplerMode: 'heun',
    schedulerType: 'karras', thinking: true, lmTemperature: 0.7, lmCfgScale: 2, lmTopK: 5, lmTopP: 0.9,
    lmNegativePrompt: 'none',
  };

  it('takes the steps, guidance, shift, ADG, DCW, sampler, scheduler and LM sampling the user set', () => {
    expect(benchmarkSettings('acestep-v15-xl-merge-sft-turbo', true, saved)).toEqual(saved);
  });

  it('keeps the model default for a value missing or out of type', () => {
    expect(benchmarkSettings('acestep-v15-xl-merge-sft-turbo', true, { guidanceScale: 'x', inferenceSteps: 0 })).toMatchObject({
      inferenceSteps: 20, guidanceScale: 5, shift: 1, useAdg: true,
    });
  });

  it('a sampler or scheduler the menu does not offer falls back to the model default', () => {
    const s = benchmarkSettings('acestep-v15-xl-turbo-bf16', true, { samplerMode: 'nope', schedulerType: 'nope' });
    expect(s).toMatchObject({ samplerMode: 'euler', schedulerType: 'linear' });
  });

  it('without a language model loaded, thinking stays off whatever was saved', () => {
    expect(benchmarkSettings('acestep-v15-xl-merge-sft-turbo', false, saved).thinking).toBe(false);
  });

  it('thinking switched off in the Create panel stays off', () => {
    expect(benchmarkSettings('acestep-v15-xl-merge-sft-turbo', true, { thinking: false }).thinking).toBe(false);
  });
});
