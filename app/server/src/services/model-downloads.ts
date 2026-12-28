// services/model-downloads.ts
//
// How each model of the Studio (shared/models.ts) is downloaded.

import path from 'path';
import { DIT_MODEL_IDS, DIT_MODELS, LM_MODEL_IDS, LM_MODELS, type ModelDownload } from '../../../shared/models.js';

/** Download source of every model the Studio can fetch. The key is the folder name in checkpoints/. */
export const MODEL_DOWNLOADS: Record<string, ModelDownload> = DIT_MODELS;

/** The language models the selector of the LM offers, smallest first. */
export const LISTED_LM_MODELS = LM_MODEL_IDS;

/** Whether `model` is a language model the Studio knows (an own-property test, like the others). */
export const isLmModel = (model: string): boolean => Object.prototype.hasOwnProperty.call(LM_MODELS, model);

/** The models offered by the menu, in its order. */
export const LISTED_DIT_MODELS: readonly string[] = DIT_MODEL_IDS;

/** Whether the Studio knows where to download `model` from. An own-property test: a name such as "constructor" is not a model. */
export const isDownloadableModel = (model: string): boolean => Object.prototype.hasOwnProperty.call(MODEL_DOWNLOADS, model) || isLmModel(model);

/**
 * Arguments of `python -m huggingface_hub.cli.hf` that download `model` into `checkpointsDir`, or null for a model without a known source.
 * Own-repository models go to checkpoints/<model>; a model that is a folder of a larger repository (`include`) is fetched alone, into checkpoints/.
 */
export function downloadArgs(model: string, checkpointsDir: string): string[] | null {
  return downloadPlan(model, checkpointsDir)?.args ?? null;
}

export interface DownloadPlan {
  /** Arguments of huggingface-cli. */
  args: string[];
  /** For a model kept in a folder of its repository: where the files land, to be moved to checkpoints/<model>, and the staging folder to remove after. */
  moveFrom?: string;
  staging?: string;
}

/** How to download `model`: the huggingface-cli arguments, and for a model kept deep in its repository, the move that finishes it. */
export function downloadPlan(model: string, checkpointsDir: string): DownloadPlan | null {
  if (!isDownloadableModel(model)) return null;
  const { repo, include, folder } = isLmModel(model) ? LM_MODELS[model] : MODEL_DOWNLOADS[model];
  if (folder) {
    // A hidden staging folder next to the models: the menu scan skips it (no weights at its top), and a failed download leaves no half model.
    const staging = path.join(checkpointsDir, `.download-${model}`);
    return { args: ['download', repo, '--include', `${folder}/*`, '--local-dir', staging], moveFrom: path.join(staging, ...folder.split('/')), staging };
  }
  if (include) return { args: ['download', repo, '--include', include, '--local-dir', checkpointsDir] };
  return { args: ['download', repo, '--local-dir', path.join(checkpointsDir, model)] };
}
