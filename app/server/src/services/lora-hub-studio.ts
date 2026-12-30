// services/lora-hub-studio.ts: the one LoRA hub of the Studio.
import { LORA_DIR } from './library-paths.js';
import { LoraHub } from './lora-hub.js';

// Where the LoRA live and which Hub to talk to: the same folder as /api/lora/available, and the same environment variables as huggingface_hub.
export const loraHub = new LoraHub({
  loraDir: LORA_DIR,
  endpoint: process.env.HF_ENDPOINT,
  token: process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN,
});

/** True while a LoRA is being installed from the Hub (the stop-on-close mechanism waits for it). */
export function loraInstallRunning(): boolean {
  return loraHub.hasRunningJob();
}
