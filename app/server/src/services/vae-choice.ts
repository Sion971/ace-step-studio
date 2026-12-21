// services/vae-choice.ts
//
// The audio decoder (VAE) chosen in the Create panel: the engine's official one or ScragVAE, a community fine-tune of its
// decoder. The engine knows both (VAE_REGISTRY in acestep/model_downloader.py) and downloads ScragVAE on first use. The choice
// is kept next to the database, so the engine starts with it (ACESTEP_VAE_CHECKPOINT) and every model switch sends it again.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';
import type { EngineSettings } from './engine-service.js';

export const VAE_VARIANTS = ['official', 'scragvae'] as const;
export type VaeVariant = (typeof VAE_VARIANTS)[number];
export const DEFAULT_VAE: VaeVariant = 'official';

export function isVaeVariant(value: unknown): value is VaeVariant {
  return typeof value === 'string' && (VAE_VARIANTS as readonly string[]).includes(value);
}

export function vaeChoiceFile(): string {
  return path.join(path.dirname(config.database.path), 'engine-vae.txt');
}

/** The kept choice; the official VAE when there is none, or anything else in the file. */
export function readVaeChoice(file: string = vaeChoiceFile()): VaeVariant {
  try {
    const kept = readFileSync(file, 'utf8').trim();
    return isVaeVariant(kept) ? kept : DEFAULT_VAE;
  } catch {
    return DEFAULT_VAE;
  }
}

export function saveVaeChoice(variant: VaeVariant, file: string = vaeChoiceFile()): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${variant}\n`);
}

/** The changes of an engine reload, with the kept VAE added unless the caller chose one. */
export function withKeptVae(changes: Partial<EngineSettings>, kept: VaeVariant = readVaeChoice()): Partial<EngineSettings> {
  return { ...changes, vae_checkpoint: changes.vae_checkpoint ?? kept };
}
