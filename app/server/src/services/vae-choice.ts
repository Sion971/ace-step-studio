// services/vae-choice.ts
//
// The audio decoder (VAE) chosen in the Create panel: the engine's official one or ScragVAE, a community fine-tune of its
// decoder. The engine knows both (VAE_REGISTRY in acestep/model_downloader.py) and downloads ScragVAE on first use. The choice
// is kept next to the database, so the engine starts with it (ACESTEP_VAE_CHECKPOINT) and every model switch sends it again.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';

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

/** The "VAE" component of the engine's init_service_wrapper (GRADIO_INIT_SERVICE_COMPONENTS in gradio-client.ts). */
export const VAE_COMPONENT_ID = 50;

/**
 * The overrides of a reload of the engine, with the kept VAE added unless the caller chose one. A component left out is
 * read from the engine's /config, which only shows its value at start: a reload without it (the quantization toggle, for
 * one) would put back the VAE the engine started with.
 */
export function withKeptVae(overrides: Map<number, unknown>, kept: VaeVariant = readVaeChoice()): Map<number, unknown> {
  if (overrides.has(VAE_COMPONENT_ID)) return overrides;
  return new Map(overrides).set(VAE_COMPONENT_ID, kept);
}

/**
 * Whether a reload failed, from the status the engine returns. initialize_service does not raise: it returns
 * "ERROR: ..." (a download that failed, the VAE's included) or "Error initializing model: ..." with False.
 */
export function initServiceFailed(status: unknown): boolean {
  return typeof status === 'string' && /^(ERROR:|Error initializing model)/.test(status.trimStart());
}
