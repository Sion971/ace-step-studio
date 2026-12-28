/**
 * Noms d'affichage des modèles DiT.
 *
 * Module partagé : `CreatePanel` (via `ModelMenu`) et `SongList` en avaient
 * chacun leur copie, qui ont divergé — celle de `SongList` renvoyait « XL »
 * pour tout modèle absent de son mapping, y compris `acestep-v15-base`.
 *
 * Volontairement sans dépendance React ni i18n : ce fichier doit rester
 * importable depuis n'importe quel composant sans en tirer d'autres.
 */
import type { TranslationKey } from '../i18n/translations';
import { DIT_MODELS, isKnownDitModel, sizeLabel, type DitModel } from '../shared/models';

export { isPureBaseModel, isTurboModel } from '../shared/models';

/** Repli lorsque l'identifiant du modèle est absent (chansons anciennes). */
const UNKNOWN_MODEL_LABEL = '—';

/**
 * Nom court affiché pour un identifiant de modèle.
 *
 * Les modèles connus passent par le mapping ; les autres (personnalisés,
 * convertis, fusionnés) sont mis en forme automatiquement :
 * `acestep-v15-base` → « Base », `mon-lora-fp16` → « Mon LoRA FP16 ».
 */
export const getModelDisplayName = (modelId?: string): string => {
  if (!modelId) return UNKNOWN_MODEL_LABEL;
  if (isKnownDitModel(modelId)) return DIT_MODELS[modelId].name;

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
  /** Taille sur disque ; « ~ » quand elle n'a pas été mesurée. */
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

/** The menu's line of each model, from the one table (shared/models.ts). */
export const MODEL_INFO: Record<string, ModelInfoEntry> = Object.fromEntries(
  Object.entries(DIT_MODELS).map(([id, model]) => {
    const { steps, guidance, vramMin, descKey, descFallback }: DitModel & { descKey: TranslationKey } = model;
    return [id, { size: sizeLabel(model.disk), steps, guidance, vramMin, descKey, descFallback }];
  }),
);

/**
 * VRAM minimale annoncée pour un modèle, ou `null` si inconnu.
 * Un modèle absent de MODEL_INFO (personnalisé, converti) ne déclenche
 * aucun avertissement : on ne sait rien de ses besoins.
 */
export const getModelVramMin = (modelId: string): number | null =>
  MODEL_INFO[modelId]?.vramMin ?? null;
