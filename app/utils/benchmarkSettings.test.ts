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
      inferenceSteps: 24, guidanceScale: 5, shift: 1, useAdg: true, dcwEnabled: false, thinking: true,
    });
  });

  it('a base model or an unknown one: 50 steps and the base guidance', () => {
    expect(benchmarkSettings('my-finetune', true)).toMatchObject({ inferenceSteps: 50, guidanceScale: 7, shift: 1, useAdg: true });
  });

  it('without a language model loaded, thinking is off (as the Create panel sends it)', () => {
    expect(benchmarkSettings('acestep-v15-turbo', false).thinking).toBe(false);
  });
});
