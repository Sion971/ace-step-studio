// The models the Studio offers, described once: name, size, memory, steps, and where each one is downloaded from.
//
// Seven files used to hold their own list (the menu, its names, the download sources, the download sizes, the LoRA checks, the training
// variants, the models route), and a new model had to be written in all of them. To add one: one entry here, its description in
// app/i18n, and its code family in ACE-Step-1.5/acestep/model_downloader.py. The order is the menu's.
//
// Read by the page and by the server: nothing is imported here, neither React nor Node.

export type ModelFamily = 'turbo' | 'base' | 'sft' | 'other';
export type ModelSize = '2B' | 'XL';

/** Bytes, decimal as Hugging Face shows them. `approx`: estimated or announced, not measured. */
export interface DiskSize {
  bytes: number;
  approx: boolean;
}

export interface ModelDownload {
  /** Hugging Face repository. */
  repo: string;
  /** Only this part of the repository (an `--include` pattern). Its files carry their own folder: they go to checkpoints/, not to checkpoints/<model>/. */
  include?: string;
  /** The model is this folder of the repository (not its root): fetched alone, then moved to checkpoints/<model>. */
  folder?: string;
}

export interface DitModel extends ModelDownload {
  name: string;
  /** 'other': a merge. */
  family: ModelFamily;
  size: ModelSize;
  disk: DiskSize;
  /** Steps the Create tab starts from (upstream Model Zoo, or judged by ear for the merges). */
  steps: number;
  /** Guidance the Create tab starts from (never on a Turbo), when it is known by ear; else the usual default. */
  guidance?: number;
  /** Least VRAM announced, in GB. */
  vramMin: number;
  /** i18n key of the description. */
  descKey: string;
  descFallback: string;
  /** Name of the variant in the engine's training code, for the models it trains on. */
  variant?: string;
}

const FULL_XL: DiskSize = { bytes: 18_800_000_000, approx: true }; // announced by download_model.sh for the Turbo and the SFT
const XL_BF16: DiskSize = { bytes: 9_975_000_000, approx: true }; // the size measured on the XL Base BF16
const SMALL: DiskSize = { bytes: 4_790_000_000, approx: true }; // the size measured on the 2B Turbo

// The key is the folder name in checkpoints/, never prefixed by an organisation: "marcorez8/" belongs to the repository. A prefixed key
// once made the same model appear twice in the menu.
export const DIT_MODELS = {
  // --- XL (4B) ---
  'acestep-v15-xl-turbo': {
    name: 'XL Turbo', family: 'turbo', size: 'XL', disk: FULL_XL, steps: 8, vramMin: 12, variant: 'xl_turbo',
    descKey: 'modelDescTurbo', descFallback: '4B, fast', repo: 'ACE-Step/acestep-v15-xl-turbo',
  },
  'acestep-v15-xl-base': {
    name: 'XL Base', family: 'base', size: 'XL', disk: FULL_XL, steps: 50, vramMin: 12, variant: 'xl_base',
    descKey: 'modelDescXlBase', descFallback: '4B, versatile', repo: 'ACE-Step/acestep-v15-xl-base',
  },
  'acestep-v15-xl-sft': {
    name: 'XL SFT', family: 'sft', size: 'XL', disk: FULL_XL, steps: 50, vramMin: 12, variant: 'xl_sft',
    descKey: 'modelDescSft', descFallback: '4B, max quality', repo: 'ACE-Step/acestep-v15-xl-sft',
  },
  'acestep-v15-xl-turbo-bf16': {
    name: 'XL Turbo BF16', family: 'turbo', size: 'XL', disk: { bytes: 9_300_000_000, approx: true }, steps: 8, vramMin: 8,
    descKey: 'modelDescBf16', descFallback: '4B BF16, compact', repo: 'marcorez8/acestep-v15-xl-turbo-bf16',
  },
  // Measured: model.safetensors is 9.97 GB (the Hugging Face page says 7.5).
  'acestep-v15-xl-base-bf16': {
    name: 'XL Base BF16', family: 'base', size: 'XL', disk: { ...XL_BF16, approx: false }, steps: 50, vramMin: 8,
    descKey: 'modelDescXlBaseBf16', descFallback: '4B BF16 base, compact', repo: 'marcorez8/acestep-v15-xl-base-bf16',
  },
  // XL SFT + XL Turbo half and half, made by merge-dit.py, saved in bf16 and published by the Studio's maintainer with its config and model
  // code (jeankassio's copy is one ComfyUI file without them: the engine could not load it).
  // RTX 5060 8 GB in flux mode, 144 s, 2026-12-09: DiT 37 s at 24 steps with CFG (8 steps: 9 s, words skipped, some artefacts).
  // 24 steps clearly better on lyrics and pronunciation; guidance 5 preferred to 3; shift 1, ADG.
  // 2026-12-16, 99 s song, same seed: 20 steps sound like 24 (DiT 26.8 s instead of 32.1 s); 16 and 12 change the lead's
  // timbre for an instant. Guidance 1 loses the guitar; a CFG interval narrower than 0-1 sounds worse.
  'acestep-v15-xl-merge-sft-turbo': {
    name: 'XL Merge SFT+Turbo', family: 'other', size: 'XL', disk: XL_BF16, steps: 20, guidance: 5, vramMin: 8,
    descKey: 'modelDescMerge', descFallback: '4B SFT+Turbo merge', repo: 'Sion971/ACE-Step-v1.5-XL-SFT-Turbo-0.5-Merge',
  },
  // Community merge 70 % Base + 30 % Turbo ("task arithmetic", Astral01): 4 shards in bf16, deep in a repository that also holds a GGUF copy
  // (not wanted). Tested on an RTX 5060 8 GB in small-card mode; 24 steps, guidance 3, shift 1 was judged the best compromise (fuller than the
  // Turbo, lyrics followed, unlike the XL Base bf16).
  'acestep-v15-xl-merge-base-turbo30': {
    name: 'XL Merge Base+Turbo 30%', family: 'other', size: 'XL', disk: XL_BF16, steps: 24, guidance: 3, vramMin: 8,
    descKey: 'modelDescMergeBaseTurbo', descFallback: '4B Base 70% + Turbo 30% merge, community',
    repo: 'Astral01/Ace-Step_v1.5_XL_Base_Turbo_0.3_Merge', folder: 'safetensors/acestep-v15-merge-base-turbo-xl-ta-0.3',
  },
  // --- 2B: lighter; the menu shows them first only when the card cannot run the XL ones ---
  // Not a repository of its own but a folder of the main one, next to the VAE, the text encoder and a language model: only that folder is wanted.
  'acestep-v15-turbo': {
    name: 'Turbo', family: 'turbo', size: '2B', disk: { ...SMALL, approx: false }, steps: 8, vramMin: 6, variant: 'turbo',
    descKey: 'modelDescTurbo2b', descFallback: '2B, fast', repo: 'ACE-Step/Ace-Step1.5', include: 'acestep-v15-turbo/*',
  },
  'acestep-v15-sft': {
    name: 'SFT', family: 'sft', size: '2B', disk: SMALL, steps: 50, vramMin: 6, variant: 'sft',
    descKey: 'modelDescSft2b', descFallback: '2B, refined', repo: 'ACE-Step/acestep-v15-sft',
  },
  'acestep-v15-base': {
    name: 'Base', family: 'base', size: '2B', disk: SMALL, steps: 50, vramMin: 6, variant: 'base',
    descKey: 'modelDescBase', descFallback: '2B, versatile', repo: 'ACE-Step/acestep-v15-base',
  },
  // 70 % Base + 30 % Turbo, made and checked on the Studio (2026-11-17), published by its maintainer: follows the lyrics where the 2B Base does
  // not; 24 steps, guidance 3-5, shift 1, ADG. RTX 5060: 30.6 s of DiT for 225 s of music at 24 steps (Turbo 8 steps: 5.4 s).
  'acestep-v15-merge-base-turbo30': {
    name: 'Merge Base+Turbo 30%', family: 'other', size: '2B', disk: SMALL, steps: 24, vramMin: 6,
    descKey: 'modelDescMergeBaseTurbo2B', descFallback: '2B Base 70% + Turbo 30% merge', repo: 'Sion971/ACE-Step-v1.5-2B-Base-Turbo-0.3-Merge',
  },
} as const satisfies Record<string, DitModel>;

export type DitModelId = keyof typeof DIT_MODELS;
export const DIT_MODEL_IDS = Object.keys(DIT_MODELS) as DitModelId[];

/** The model of a Studio nobody configured: the page before the engine answers, and the server without DEFAULT_MODEL. */
export const DEFAULT_DIT_MODEL: DitModelId = 'acestep-v15-xl-turbo-bf16';

/** The language models, smallest first. The 1.7B is a folder of the main repository, fetched alone like the 2B Turbo. */
export const LM_MODELS: Record<string, ModelDownload & { disk: DiskSize }> = {
  'acestep-5Hz-lm-0.6B': { repo: 'ACE-Step/acestep-5Hz-lm-0.6B', disk: { bytes: 1_200_000_000, approx: true } }, // 0.6 G parameters on 2 bytes
  'acestep-5Hz-lm-1.7B': { repo: 'ACE-Step/Ace-Step1.5', include: 'acestep-5Hz-lm-1.7B/*', disk: { bytes: 3_760_000_000, approx: false } }, // measured
  'acestep-5Hz-lm-4B': { repo: 'ACE-Step/acestep-5Hz-lm-4B', disk: { bytes: 8_000_000_000, approx: true } }, // 4 G parameters on 2 bytes
};
export const LM_MODEL_IDS: readonly string[] = Object.keys(LM_MODELS);

/** One of the Studio's own models (an own-property test: "constructor" is not a model). */
export const isKnownDitModel = (id: string): id is DitModelId => Object.prototype.hasOwnProperty.call(DIT_MODELS, id);

/** `marcorez8/acestep-v15-xl-turbo-bf16` -> `acestep-v15-xl-turbo-bf16`: the folder the engine uses. */
export const modelFolder = (model: string): string => model.split('/').pop() || model;

// What a model can do is read from its name, so that a model the user made (converted, merged) follows the same rules.

/** Turbo: no CFG, about 20 steps at most, Euler sampler only. A merge behaves like the SFT or the Base it was made from. */
export const isTurboModel = (id?: string): boolean => !!id && id.includes('turbo') && !id.includes('merge');

/** Pure Base: the only kind the engine offers Lego, Extract and Complete for (model_config.py). */
export const isPureBaseModel = (id?: string): boolean => {
  const name = (id || '').toLowerCase();
  return name.includes('base') && !name.includes('turbo') && !name.includes('sft') && !name.includes('merge');
};

const kindOf = (id: string) => (isTurboModel(id) ? 'turbo' : isPureBaseModel(id) ? 'base' : 'other');

/**
 * A name typed for a model made from `source` ("merge" for a merge): the Studio reads the steps, the CFG and the tasks in the names, so
 * what the typed one lacks is added to it.
 */
export function sameKind(name: string, source: string): string {
  const merged = name.includes('merge') ? name : `${name}-merge`;
  if (!name || source.includes('merge')) return name && merged;
  const kind = kindOf(source);
  if (kindOf(name) === kind) return name;
  const named = `${name}-${kind}`;
  return kind !== 'other' && kindOf(named) === kind ? named : merged;
}

/** "9.3 GB", "~18.8 GB" when it was not measured. */
export const sizeLabel = ({ bytes, approx }: DiskSize): string => `${approx ? '~' : ''}${Number((bytes / 1e9).toFixed(1))} GB`;
