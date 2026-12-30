// services/lmSwitch.ts
//
// « Appliquer les réglages du LM » : télécharger le modèle de langage s'il manque, puis le charger.
//
// Le sélecteur proposait 0.6B, 1.7B et 4B, mais rien ne téléchargeait un LM depuis l'interface : le moteur ne le fait qu'à SON démarrage, pour le LM par défaut. Un LM absent
// du disque ne pouvait donc pas être choisi. Sans React, avec `fetch` injecté : le déroulement est testé seul.
import { modelsApi } from './modelsApi';

/** The audio decoders the engine knows (VAE_REGISTRY in acestep/model_downloader.py). */
export type VaeVariant = 'official' | 'scragvae';

export type LmApplyProgress = { kind: 'downloading'; percent?: number } | { kind: 'applying' };

export type LmApplyResult =
  // loraLost: the reload dropped the loaded LoRA and the server could not put it back (lora.ts, reapplyLoraAfterReload).
  | { ok: true; loraLost?: true }
  | { ok: false; stage: 'download' }
  | { ok: false; stage: 'switch'; reason: string };

export interface LmApplyOptions {
  token: string;
  /** Le modèle de musique (DiT) déjà choisi : il ne change pas ici. */
  selectedModel: string;
  /** Empty when no local language model is used (OpenRouter): only the VAE is then sent. */
  lmModel: string;
  lmBackend: 'pt' | 'vllm';
  /** The audio decoder to load with it; left out, the server keeps the one in use. */
  vae?: VaeVariant;
  /** Les LM présents sur le disque ; null tant que le serveur ne l'a pas dit (alors rien n'est téléchargé : on ne devine pas). */
  lmOnDisk: readonly string[] | null;
  onProgress: (progress: LmApplyProgress) => void;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
}

export async function applyLmSettings(options: LmApplyOptions): Promise<LmApplyResult> {
  const { token, selectedModel, lmModel, lmBackend, lmOnDisk, vae, onProgress, fetchFn } = options;

  if (lmModel && lmOnDisk !== null && !lmOnDisk.includes(lmModel)) {
    onProgress({ kind: 'downloading' });
    if (!(await modelsApi.download(lmModel, token, (percent) => onProgress({ kind: 'downloading', percent }), fetchFn))) return { ok: false, stage: 'download' };
  }

  onProgress({ kind: 'applying' });
  const result = await modelsApi.switchTo({ model: selectedModel, ...(lmModel ? { lmModel, lmBackend } : {}), ...(vae ? { vae } : {}) }, token, fetchFn);
  if ('reason' in result) return { ok: false, stage: 'switch', reason: result.reason };
  return result.lora === 'lost' || result.lora === 'cleared' ? { ok: true, loraLost: true } : { ok: true };
}

/** Les LM présents sur le disque d'après la liste des modèles du serveur ; null si le serveur ne le dit pas (serveur plus ancien : rien n'est deviné). */
export function lmOnDiskFrom(list: unknown): string[] | null {
  if (!Array.isArray(list)) return null;
  return list
    .filter((m): m is { name: string; is_preloaded: boolean } => !!m && typeof m === 'object' && typeof (m as { name?: unknown }).name === 'string' && (m as { is_preloaded?: unknown }).is_preloaded === true)
    .map((m) => m.name);
}
