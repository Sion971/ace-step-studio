// utils/benchmarkSettings.ts
//
// The generation settings a benchmark run uses for a model: those the Create panel holds now, which it saves on the
// server a second after each change (settingsApi), so that a run measures the settings the user generates with. A value
// missing or out of type falls back to the one the Create panel starts the model with (applyModelDefaults in
// CreatePanel.tsx). The server records them in the run (services/benchmark.ts), and the run shows them.
import { isTurboModel, MODEL_INFO } from './modelNames';
import { defaultGuidance } from './guidanceDefaults';
import { DEFAULT_GENERATION_SETTINGS as D, GENERATION_SETTINGS } from './generationSettings';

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

/** `lmLoaded`: whether a language model is loaded; without one the Create panel sends thinking off (generationPayload.ts).
 *  `saved`: the settings the Create panel saved on the server (GET /api/settings), if read. */
export function benchmarkSettings(model: string, lmLoaded: boolean, saved?: Record<string, unknown>): BenchmarkSettings {
  const defaults = modelDefaults(model, lmLoaded);
  if (!saved) return defaults;
  const num = (v: unknown, d: number, min = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= min ? v : d);
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);
  const oneOf = (v: unknown, values: readonly (string | number)[], d: string | undefined) =>
    (typeof v === 'string' && values.includes(v) ? v : d);
  return {
    inferenceSteps: Math.round(num(saved.inferenceSteps, defaults.inferenceSteps, 1)),
    guidanceScale: num(saved.guidanceScale, defaults.guidanceScale),
    shift: num(saved.shift, defaults.shift),
    useAdg: bool(saved.useAdg, defaults.useAdg),
    dcwEnabled: bool(saved.dcwEnabled, defaults.dcwEnabled),
    samplerMode: oneOf(saved.samplerMode, GENERATION_SETTINGS.samplerMode.values, defaults.samplerMode),
    schedulerType: oneOf(saved.schedulerType, GENERATION_SETTINGS.schedulerType.values, defaults.schedulerType),
    thinking: lmLoaded && bool(saved.thinking, defaults.thinking),
    lmTemperature: num(saved.lmTemperature, defaults.lmTemperature),
    lmCfgScale: num(saved.lmCfgScale, defaults.lmCfgScale),
    lmTopK: num(saved.lmTopK, defaults.lmTopK),
    lmTopP: num(saved.lmTopP, defaults.lmTopP),
    lmNegativePrompt: str(saved.lmNegativePrompt, defaults.lmNegativePrompt),
  };
}

function modelDefaults(model: string, lmLoaded: boolean): BenchmarkSettings {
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
