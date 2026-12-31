// services/loaded-models.ts
//
// What the engine runs, for everyone who needs to know: the state shown by the page, the model written with a finished song, the
// LoRA checks. It was kept in routes/generate.ts, so a service had to import a route.
import { DEFAULT_DIT_MODEL } from '../../../shared/models.js';
import { config } from '../config/index.js';
import { startupLmModel } from './lm-startup.js';

export interface LoadedModels { dit: string; lm: string; lmBackend: string }

/** What the launcher starts the engine with. The engine's /health does not report its LM (its handler never records the name), so
 *  until a switch the app shows this one, not a hard-coded 0.6B. */
export function startupModels(env: NodeJS.ProcessEnv = process.env): LoadedModels {
  const isWithoutLm = env.INIT_LLM === 'false';
  return {
    dit: env.DEFAULT_MODEL || DEFAULT_DIT_MODEL,
    lm: isWithoutLm ? '' : startupLmModel(),
    lmBackend: isWithoutLm ? '' : 'pt',
  };
}

/** The same with what the engine is really given: LM_BACKEND, and the model of the configuration. */
export const launchModels = (): LoadedModels => {
  const models = startupModels();
  return { dit: config.pipeline.defaultModel, lm: models.lm, lmBackend: process.env.LM_BACKEND || 'pt' };
};

/** As the last switch, or the engine's last answer, left it; dit is '' when the engine has no model. Changed in place. */
export const loaded: LoadedModels = startupModels();

let isGenerating = false;
/** A song is on the engine: no model switch meanwhile. */
export const setGenerationInProgress = (value: boolean): void => { isGenerating = value; };
export const isGenerationInProgress = (): boolean => isGenerating;
