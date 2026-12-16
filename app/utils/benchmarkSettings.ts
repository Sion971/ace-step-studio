// utils/benchmarkSettings.ts
//
// The generation settings a benchmark run uses for a model: those the Create panel starts the model with
// (applyModelDefaults in CreatePanel.tsx), without the user's own steps or guidance, so that two runs of the same model
// compare. The server records them in the run (services/benchmark.ts).
import { isTurboModel, MODEL_INFO } from './modelNames';
import { defaultGuidance } from './guidanceDefaults';
import { DEFAULT_GENERATION_SETTINGS as D } from './generationSettings';

export interface BenchmarkSettings {
  inferenceSteps: number;
  guidanceScale: number;
  shift: number;
  useAdg: boolean;
  dcwEnabled: boolean;
  samplerMode?: string;
  schedulerType?: string;
  thinking: boolean;
  lmTemperature: number;
  lmCfgScale: number;
  lmTopK: number;
  lmTopP: number;
  lmNegativePrompt: string;
}

/** `lmLoaded`: whether a language model is loaded; without one the Create panel sends thinking off (generationPayload.ts). */
export function benchmarkSettings(model: string, lmLoaded: boolean): BenchmarkSettings {
  // The language model's sampling, as the Create panel starts it (DEFAULT_GENERATION_SETTINGS): it weighs on the time too.
  const lm = {
    thinking: lmLoaded, lmTemperature: D.lmTemperature, lmCfgScale: D.lmCfgScale, lmTopK: D.lmTopK, lmTopP: D.lmTopP,
    lmNegativePrompt: D.lmNegativePrompt,
  };
  if (isTurboModel(model)) {
    return {
      ...lm,
      inferenceSteps: 8, guidanceScale: defaultGuidance(true, false), shift: 3, useAdg: false, dcwEnabled: true,
      samplerMode: 'euler', schedulerType: 'linear',
    };
  }
  return {
    ...lm,
    inferenceSteps: MODEL_INFO[model]?.steps ?? 50,
    guidanceScale: MODEL_INFO[model]?.guidance ?? defaultGuidance(false, false),
    shift: 1, useAdg: true, dcwEnabled: false,
  };
}
