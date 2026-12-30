// services/lora-state.ts
//
// The LoRA the server holds as loaded. Kept here: the interface reads it without asking the engine, which does not tell it either.
import { engineLora } from './engine-service.js';
import { describeLoadFailure } from './lora-engine-status.js';
import { noteQuantizationSwitch } from './quantization-switch.js';

export interface LoraState { loaded: boolean; active: boolean; scale: number; path: string }

const NONE: LoraState = { loaded: false, active: false, scale: 1.0, path: '' };
export const loraState: LoraState = { ...NONE };
/** Without a value: no LoRA. */
export const setLoraState = (next: LoraState = NONE): void => { Object.assign(loraState, next); };

/** A copy of the LoRA state, for the generation log (the engine does not say which scale a generation used). */
export const getLoraState = () => ({ ...loraState });

// The engine forgets its LoRA when it restarts (crash, CUDA error): the server must not go on saying it is loaded, or the interface
// would show a LoRA that is not there (it now reads this state when the Create page opens).
import('./pipeline-manager.js').then(({ pipelineManager }) => {
  pipelineManager.onRestart(() => {
    noteQuantizationSwitch(true); // the engine starts again with its launch settings
    setLoraState();
  });
}).catch(() => {});

/**
 * After the engine reloaded (a VAE or language model change reloads the DiT too), puts back the LoRA the
 * server holds, with its strength and its on/off state: the engine forgets it on a reload, while this state and the interface
 * went on saying it was loaded, and songs came out without it, the generation log still naming it. A DiT change only forgets it
 * (a LoRA is made for one model; the interface unloads it then). 'lost': the engine did not take it back, so it is no longer
 * held as loaded.
 */
export async function reapplyLoraAfterReload(ditChanged: boolean): Promise<'none' | 'reloaded' | 'cleared' | 'lost'> {
  if (!loraState.loaded) return 'none';
  const kept = { ...loraState };
  if (ditChanged) {
    setLoraState();
    return 'cleared';
  }
  try {
    const status = await engineLora.load(kept.path);
    // Already in use: only the language model was loaded, the DiT and its LoRA never moved.
    if (describeLoadFailure(status, kept.path) && !/already in use/i.test(status)) throw new Error(status);
    await engineLora.setScale(kept.scale);
    if (!kept.active) await engineLora.setEnabled(false);
    console.log(`[LoRA] put back after the engine reload: ${kept.path} at strength ${kept.scale}${kept.active ? '' : ' (off)'}`);
    return 'reloaded';
  } catch (error) {
    console.warn('[LoRA] not put back after the engine reload:', error instanceof Error ? error.message : error);
    setLoraState();
    return 'lost';
  }
}
