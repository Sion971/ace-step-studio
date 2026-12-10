// services/model-downloads.ts
//
// Which DiT models the Studio lists, and where each one is downloaded from.
//
// The list used to be written twice in routes/generate.ts (the models route and the download route), XL only, and a third copy of the
// repositories lives in services/acestep.ts. A model that was listed but had no repository could not be downloaded, and a model with a
// repository but not listed could not be chosen: one table now says both, and a test checks that they agree.
//
// Where the 2B models come from (ACE-Step's own INSTALL.md, and the repositories' file lists, read on Hugging Face):
//  - acestep-v15-turbo is NOT a repository of its own: it is a folder of the main repository ACE-Step/Ace-Step1.5, next to the VAE, the text
//    encoder and a language model. Only that folder is wanted (`--include`), downloaded into checkpoints/ so that it lands in checkpoints/acestep-v15-turbo/.
//  - acestep-v15-base has its own repository, with the files at its root: it is downloaded into checkpoints/acestep-v15-base/, like the XL ones.
//  - acestep-v15-sft has its own repository, with the files at its root like base (checked on a real download: model.safetensors in one file, config.json, silence_latent.pt, the .py files of the model).
//
// The language models (LM) are listed in a second table: same download mechanism, but they are not DiT models (no menu of DiT models, no post-processing of the download).
//  - acestep-5Hz-lm-0.6B and acestep-5Hz-lm-4B have a repository each (SUBMODEL_REGISTRY of the engine's model_downloader.py).
//  - acestep-5Hz-lm-1.7B is a folder of the main repository ACE-Step/Ace-Step1.5 (about 3.5 GB), fetched alone like the 2B turbo.
//
// The community XL Base/Turbo merge (70 % Base, 30 % Turbo, "task arithmetic") of Astral01 keeps its model deep in the repository
// (safetensors/acestep-v15-merge-base-turbo-xl-ta-0.3/: config, 4 shards of 2.49 GB, index, model code, silence latent; the repository
// also holds a GGUF copy, not wanted): only that folder is fetched, into a staging folder, then moved to checkpoints/<model>.

import path from 'path';

export interface ModelDownload {
  /** Hugging Face repository. */
  repo: string;
  /** Only this part of the repository (a `--include` pattern). Its files carry their own folder: they go to checkpoints/, not to checkpoints/<model>/. */
  include?: string;
  /** The model is this folder of the repository (not its root): fetched alone, then moved to checkpoints/<model>. */
  folder?: string;
}

/** Download source of every model the Studio can fetch. The key is the folder name in checkpoints/, never prefixed by an organisation. */
export const MODEL_DOWNLOADS: Record<string, ModelDownload> = {
  // XL (4B)
  'acestep-v15-xl-turbo': { repo: 'ACE-Step/acestep-v15-xl-turbo' },
  'acestep-v15-xl-base': { repo: 'ACE-Step/acestep-v15-xl-base' },
  'acestep-v15-xl-sft': { repo: 'ACE-Step/acestep-v15-xl-sft' },
  // The "marcorez8/" prefix belongs to the VALUE (the real repository), never to the key (the folder name on disk).
  'acestep-v15-xl-turbo-bf16': { repo: 'marcorez8/acestep-v15-xl-turbo-bf16' },
  'acestep-v15-xl-base-bf16': { repo: 'marcorez8/acestep-v15-xl-base-bf16' },
  // XL SFT + XL Turbo half and half, made by merge-dit.py and published by the Studio's maintainer (2026-12-09), with config and
  // model code. (jeankassio's copy is one ComfyUI file without them: the engine could not load it.)
  'acestep-v15-xl-merge-sft-turbo': { repo: 'Sion971/ACE-Step-v1.5-XL-SFT-Turbo-0.5-Merge' },
  'acestep-v15-xl-merge-base-turbo30': { repo: 'Astral01/Ace-Step_v1.5_XL_Base_Turbo_0.3_Merge', folder: 'safetensors/acestep-v15-merge-base-turbo-xl-ta-0.3' },
  // 2B
  'acestep-v15-turbo': { repo: 'ACE-Step/Ace-Step1.5', include: 'acestep-v15-turbo/*' },
  'acestep-v15-sft': { repo: 'ACE-Step/acestep-v15-sft' },
  'acestep-v15-base': { repo: 'ACE-Step/acestep-v15-base' },
  // 2B merge 70 % Base + 30 % Turbo, made and checked on the Studio (2026-11-17), published by its maintainer.
  'acestep-v15-merge-base-turbo30': { repo: 'Sion971/ACE-Step-v1.5-2B-Base-Turbo-0.3-Merge' },
};

/** Download source of every language model the Studio can fetch (folder name in checkpoints/ -> source). */
export const LM_DOWNLOADS: Record<string, ModelDownload> = {
  'acestep-5Hz-lm-0.6B': { repo: 'ACE-Step/acestep-5Hz-lm-0.6B' },
  'acestep-5Hz-lm-1.7B': { repo: 'ACE-Step/Ace-Step1.5', include: 'acestep-5Hz-lm-1.7B/*' },
  'acestep-5Hz-lm-4B': { repo: 'ACE-Step/acestep-5Hz-lm-4B' },
};

/** The language models the selector of the LM offers, smallest first. */
export const LISTED_LM_MODELS: readonly string[] = ['acestep-5Hz-lm-0.6B', 'acestep-5Hz-lm-1.7B', 'acestep-5Hz-lm-4B'];

/** Whether `model` is a language model the Studio knows (an own-property test, like the others). */
export const isLmModel = (model: string): boolean => Object.prototype.hasOwnProperty.call(LM_DOWNLOADS, model);

/** The models offered by the menu, in the order the server proposes them (the client has its own display order). Each one has a download source. */
export const LISTED_DIT_MODELS: readonly string[] = [
  'acestep-v15-xl-turbo',
  'acestep-v15-xl-base',
  'acestep-v15-xl-sft',
  'acestep-v15-xl-turbo-bf16',
  'acestep-v15-xl-base-bf16',
  'acestep-v15-xl-merge-sft-turbo',
  'acestep-v15-xl-merge-base-turbo30',
  'acestep-v15-turbo',
  'acestep-v15-sft',
  'acestep-v15-base',
  'acestep-v15-merge-base-turbo30',
];

/** Whether the Studio knows where to download `model` from. An own-property test: a name such as "constructor" is not a model. */
export const isDownloadableModel = (model: string): boolean => Object.prototype.hasOwnProperty.call(MODEL_DOWNLOADS, model) || isLmModel(model);

/**
 * Arguments of `python -m huggingface_hub.commands.huggingface_cli` that download `model` into `checkpointsDir`, or null for a model without a known source.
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
  const { repo, include, folder } = isLmModel(model) ? LM_DOWNLOADS[model] : MODEL_DOWNLOADS[model];
  if (folder) {
    // A hidden staging folder next to the models: the menu scan skips it (no weights at its top), and a failed download leaves no half model.
    const staging = path.join(checkpointsDir, `.download-${model}`);
    return { args: ['download', repo, '--include', `${folder}/*`, '--local-dir', staging], moveFrom: path.join(staging, ...folder.split('/')), staging };
  }
  if (include) return { args: ['download', repo, '--include', include, '--local-dir', checkpointsDir] };
  return { args: ['download', repo, '--local-dir', path.join(checkpointsDir, model)] };
}
