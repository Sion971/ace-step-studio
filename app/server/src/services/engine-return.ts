// services/engine-return.ts
//
// A training stops the engine to have the card for itself. It then comes back as it was: the same models, the same LoRA. It started
// with those of the launch, and the page said "loaded" for a LoRA no song had. Not for a crash: the model may be its cause, and
// pipeline-manager.ts starts the launch one.
import { launchModels, loaded } from './loaded-models.js';
import { loraState, reapplyLoraAfterReload } from './lora-state.js';
import { beginModelSwitch } from './model-switch.js';
import { pipelineManager } from './pipeline-manager.js';
import { isQuantizationSwitchedOff } from './quantization-switch.js';

/** The longest start waited for (an XL model on a slow disk). */
const MAX_WAIT_MS = 15 * 60_000;

/** True once the engine answers; false as soon as it cannot be waited for: another training, a failure for good. */
async function isBack(): Promise<boolean> {
  const deadline = Date.now() + MAX_WAIT_MS;
  while (pipelineManager.getStatus().state !== 'ready') {
    if (pipelineManager.stoppedFor() || Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return true;
}

export async function bringEngineBack(): Promise<void> {
  const launch = launchModels();
  const endSwitch = beginModelSwitch(); // the songs asked for meanwhile wait: they would be made without the LoRA
  try {
    await pipelineManager.start({
      dit: loaded.dit || launch.dit,
      lm: loaded.lm,
      lmBackend: loaded.lm === launch.lm ? launch.lmBackend : loaded.lmBackend,
      isQuantizationOff: isQuantizationSwitchedOff(),
    });
    // A crash on the way forgets the LoRA (lora-state.ts), and there is then nothing to take back.
    if (await isBack() && loraState.loaded) await reapplyLoraAfterReload(false);
  } finally {
    endSwitch();
  }
}
