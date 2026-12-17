/**
 * Noms d'affichage des modèles DiT.
 *
 * Module partagé : `CreatePanel` (via `ModelMenu`) et `SongList` en avaient
 * chacun leur copie, qui ont divergé — celle de `SongList` renvoyait « XL »
 * pour tout modèle absent de son mapping, y compris `acestep-v15-base`.
 *
 * Volontairement sans dépendance React ni i18n : ce fichier doit rester
 * importable depuis n'importe quel composant sans en tirer d'autres.
 * (L'import de TYPE ci-dessous est effacé à la compilation : il ne tire rien à l'exécution.)
 */
import type { TranslationKey } from '../i18n/translations';

/** Repli lorsque l'identifiant du modèle est absent (chansons anciennes). */
const UNKNOWN_MODEL_LABEL = '—';

const DISPLAY_NAMES: Record<string, string> = {
  // Famille 2B — ~4,5 Go sur disque, tourne confortablement sous 8 Go de VRAM
  'acestep-v15-base': 'Base',
  'acestep-v15-sft': 'SFT',
  'acestep-v15-turbo': 'Turbo',
  'acestep-v15-merge-base-turbo30': 'Merge Base+Turbo 30%',
  // Famille XL (DiT 4B)
  'acestep-v15-xl-base': 'XL Base',
  'acestep-v15-xl-sft': 'XL SFT',
  'acestep-v15-xl-turbo': 'XL Turbo',
  'acestep-v15-xl-turbo-bf16': 'XL Turbo BF16',
  'acestep-v15-xl-base-bf16': 'XL Base BF16',
  'acestep-v15-xl-merge-sft-turbo': 'XL Merge SFT+Turbo',
  'acestep-v15-xl-merge-base-turbo30': 'XL Merge Base+Turbo 30%',
};

/**
 * Nom court affiché pour un identifiant de modèle.
 *
 * Les modèles connus passent par le mapping ; les autres (personnalisés,
 * convertis, fusionnés) sont mis en forme automatiquement :
 * `acestep-v15-base` → « Base », `mon-lora-fp16` → « Mon LoRA FP16 ».
 */
export const getModelDisplayName = (modelId?: string): string => {
  if (!modelId) return UNKNOWN_MODEL_LABEL;
  if (DISPLAY_NAMES[modelId]) return DISPLAY_NAMES[modelId];

  let name = modelId.includes('/') ? modelId.split('/').pop()! : modelId;
  name = name
    .replace(/^acestep-v15-/i, '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    // Abréviations
    .replace(/\bXl\b/g, 'XL')
    .replace(/\bBf16\b/g, 'BF16')
    .replace(/\bFp16\b/g, 'FP16')
    .replace(/\bFp32\b/g, 'FP32')
    .replace(/\bLora\b/g, 'LoRA')
    // SFT+Turbo doit passer avant SFT et Turbo pris séparément
    .replace(/Sft Turbo/gi, 'SFT+Turbo')
    .replace(/\bSft\b/g, 'SFT');
  return name;
};

export interface ModelInfoEntry {
  /** Taille sur disque, dossier complet. Mesurée quand le modèle est installé. */
  size: string;
  /** Nombre de steps de diffusion recommandé (source : Model Zoo amont). */
  steps: number;
  /** Guidance the Create tab starts from for this model (non-Turbo only), when it is known by ear; else the usual default. */
  guidance?: number;
  /** VRAM minimale annoncée, en Go. Sert à signaler les modèles trop lourds. */
  vramMin: number;
  /** Clé i18n de la description ; `descFallback` sert si la clé n'existe pas. */
  descKey: TranslationKey;
  descFallback: string;
}

/**
 * Métadonnées d'affichage des modèles du Model Zoo.
 *
 * Tailles : mesurées sur disque (`du -sh ACE-Step-1.5/checkpoints/*`) pour les
 * modèles installés, estimées par analogie sinon — le dossier contient plus que
 * le seul `model.safetensors`, d'où l'écart avec les chiffres annoncés en amont.
 *
 * Steps et VRAM : documentation amont (README, section Model Zoo). Les modèles
 * turbo tournent sans CFG en 8 steps ; base et sft utilisent CFG en 50 steps.
 */
export const MODEL_INFO: Record<string, ModelInfoEntry> = {
  // --- Famille 2B ---------------------------------------------------------
  'acestep-v15-base': {
    size: '4.5 GB', steps: 50, vramMin: 6,
    descKey: 'modelDescBase', descFallback: '2B, versatile',
  },
  // 2B merge 70 % Base + 30 % Turbo: follows the lyrics where the 2B Base does not; 24 steps, guidance 3-5, shift 1, ADG.
  // RTX 5060: 30.6 s of DiT for 225 s of music at 24 steps (Turbo 8 steps: 5.4 s).
  'acestep-v15-merge-base-turbo30': {
    size: '4.8 GB', steps: 24, vramMin: 6,
    descKey: 'modelDescMergeBaseTurbo2B', descFallback: '2B Base 70% + Turbo 30% merge',
  },
  'acestep-v15-sft': {
    size: '4.5 GB', steps: 50, vramMin: 6,
    descKey: 'modelDescSft2b', descFallback: '2B, refined',
  },
  'acestep-v15-turbo': {
    size: '~4.5 GB', steps: 8, vramMin: 6,
    descKey: 'modelDescTurbo2b', descFallback: '2B, fast',
  },
  // --- Famille XL (DiT 4B) ------------------------------------------------
  'acestep-v15-xl-base': {
    size: '18.8 GB', steps: 50, vramMin: 12,
    descKey: 'modelDescXlBase', descFallback: '4B, versatile',
  },
  'acestep-v15-xl-sft': {
    size: '18.8 GB', steps: 50, vramMin: 12,
    descKey: 'modelDescSft', descFallback: '4B, max quality',
  },
  'acestep-v15-xl-turbo': {
    size: '18.8 GB', steps: 8, vramMin: 12,
    descKey: 'modelDescTurbo', descFallback: '4B, fast',
  },
  'acestep-v15-xl-turbo-bf16': {
    size: '9.3 GB', steps: 8, vramMin: 8,
    descKey: 'modelDescBf16', descFallback: '4B BF16, compact',
  },
  'acestep-v15-xl-base-bf16': {
    size: '10 GB', steps: 50, vramMin: 8,
    descKey: 'modelDescXlBaseBf16', descFallback: '4B BF16 base, compact',
  },
  // XL SFT + XL Turbo half and half, made by merge-dit.py, saved in bf16; published as Sion971/ACE-Step-v1.5-XL-SFT-Turbo-0.5-Merge.
  // RTX 5060 8 GB in flux mode, 144 s, 2026-12-09: DiT 37 s at 24 steps with CFG (8 steps: 9 s, words skipped, some artefacts).
  // 24 steps clearly better on lyrics and pronunciation; guidance 5 preferred to 3; shift 1, ADG.
  // 2026-12-16, 99 s song, same seed: 20 steps sound like 24 (DiT 26.8 s instead of 32.1 s); 16 and 12 change the lead's
  // timbre for an instant. Guidance 1 loses the guitar; a CFG interval narrower than 0-1 sounds worse.
  'acestep-v15-xl-merge-sft-turbo': {
    size: '10 GB', steps: 20, guidance: 5, vramMin: 8,
    descKey: 'modelDescMerge', descFallback: '4B SFT+Turbo merge',
  },
  // Community merge 70 % Base + 30 % Turbo (Astral01): 4 shards in bf16. Tested on an RTX 5060 8 GB in small-card mode; 24 steps,
  // guidance 3, shift 1 was judged the best compromise (fuller than the Turbo, lyrics followed, unlike the XL Base bf16).
  'acestep-v15-xl-merge-base-turbo30': {
    size: '10 GB', steps: 24, guidance: 3, vramMin: 8,
    descKey: 'modelDescMergeBaseTurbo', descFallback: '4B Base 70% + Turbo 30% merge, community',
  },
};

/**
 * Variante turbo : pas de CFG, ~20 steps maximum, échantillonneur euler seul.
 * Le modèle fusionné SFT+Turbo se comporte comme un SFT (50 steps, CFG).
 */
export const isTurboModel = (modelId: string): boolean => {
  if (modelId.includes('merge')) return false;
  return modelId.includes('turbo');
};

/**
 * VRAM minimale annoncée pour un modèle, ou `null` si inconnu.
 * Un modèle absent de MODEL_INFO (personnalisé, converti) ne déclenche
 * aucun avertissement : on ne sait rien de ses besoins.
 */
export const getModelVramMin = (modelId: string): number | null =>
  MODEL_INFO[modelId]?.vramMin ?? null;

/**
 * Modèle base PUR : seul type de modèle pour lequel le moteur propose Lego, Extract et Complete (les turbo, SFT et fusions
 * n'ont que text2music, repaint et cover). Même règle que `isPureBaseModel` côté serveur.
 */
export const isPureBaseModel = (modelId?: string): boolean => {
  const id = (modelId || '').toLowerCase();
  return id.includes('base') && !id.includes('turbo') && !id.includes('sft') && !id.includes('merge');
};
