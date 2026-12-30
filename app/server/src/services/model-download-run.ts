// services/model-download-run.ts: the download itself; who follows it is in model-download-jobs.ts, where each model comes from in model-downloads.ts.
import path from 'path';
import { resolvePythonPath } from './acestep.js';
import { engineFolder } from './engine-folder.js';
import type { DownloadEvent } from './model-download-jobs.js';
import { downloadPlan, isLmModel } from './model-downloads.js';

/** The last line that says something: neither empty nor a progress bar. Of an address, only the host (Hugging Face signs them, 900 characters). */
const lastWords = (text: string): string => (text.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line && !/\d+%\|/.test(line)).at(-1) ?? '').replace(/(https?:\/\/[^/\s)]+\/)[^\s)]+/g, '$1…');

/** Downloads a model of the menu with the `hf` command, then puts its files in place; reports through `send`. */
export async function runModelDownload(model: string, send: (event: DownloadEvent) => void): Promise<void> {
  const ACESTEP_DIR = engineFolder();
  const modelDir = path.join(ACESTEP_DIR, 'checkpoints', model);
  const plan = downloadPlan(model, path.join(ACESTEP_DIR, 'checkpoints'))!;

  // Download via the `hf` command of huggingface_hub (same as all other models, with progress bar)
  const { spawn } = await import('child_process');
  const pythonPath = resolvePythonPath(ACESTEP_DIR);
  const proc = spawn(pythonPath, [
    // huggingface_hub.cli.hf (the `hf` command) exists from 0.32 on; huggingface_hub.commands, which held the old
    // huggingface-cli, was removed in 1.0, so the old module name broke every download on a newer hub.
    '-m', 'huggingface_hub.cli.hf', ...plan.args,
  ], {
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_ENABLE_HF_TRANSFER: '1' },
  });

  console.log(`[Download] ${model}: started`);
  let said = ''; // the end of what it wrote, for the reason of a failure

  proc.stdout?.on('data', (chunk: Buffer) => {
    const line = chunk.toString().trim();
    if (line) send({ status: 'progress', model, message: line });
  });
  proc.stderr?.on('data', (chunk: Buffer) => {
    said = (said + chunk.toString()).slice(-4000);
    const line = chunk.toString().trim();
    if (line && !line.includes('Warning')) send({ status: 'progress', model, message: line });
  });
  proc.on('error', (err) => {
    console.error(`[Download] ${model}: could not start: ${err.message}`);
    send({ status: 'error', model, message: `Download failed: ${err.message}` });
  });
  proc.on('close', async (code) => {
    if (code === 0) console.log(`[Download] ${model}: complete`);
    else console.error(`[Download] ${model}: failed (exit ${code})${lastWords(said) && `: ${lastWords(said)}`}`);
    // A language model needs none of the post-processing below, which is made for DiT models (it would copy the config of the XL SFT into a folder that lacks one).
    if (code === 0 && isLmModel(model)) {
      send({ status: 'done', model, message: 'Download complete' });
      return;
    }
    if (code === 0) {
      // Post-process: rename safetensors + copy config from reference model
      try {
        const { readdirSync, existsSync, copyFileSync, renameSync, mkdirSync, rmSync } = await import('fs');
        // A model kept in a folder of its repository: its files move from the staging folder to checkpoints/<model>.
        if (plan.moveFrom && plan.staging) {
          mkdirSync(modelDir, { recursive: true });
          for (const f of readdirSync(plan.moveFrom)) renameSync(path.join(plan.moveFrom, f), path.join(modelDir, f));
          rmSync(plan.staging, { recursive: true, force: true });
          send({ status: 'progress', model, message: `Moved to checkpoints/${model}` });
        }
        // Rename a single .safetensors to model.safetensors if needed. Never a shard of a sharded model: its index names every
        // shard, and renaming the first one would break the model.
        if (!existsSync(path.join(modelDir, 'model.safetensors')) && !existsSync(path.join(modelDir, 'model.safetensors.index.json'))) {
          const files = readdirSync(modelDir).filter(f => f.endsWith('.safetensors'));
          if (files.length > 0) {
            renameSync(path.join(modelDir, files[0]), path.join(modelDir, 'model.safetensors'));
            send({ status: 'progress', model, message: `Renamed ${files[0]} → model.safetensors` });
          }
        }
        // Copy config.json from xl-sft if missing
        if (!existsSync(path.join(modelDir, 'config.json'))) {
          const refDir = path.join(ACESTEP_DIR, 'checkpoints', 'acestep-v15-xl-sft');
          for (const fname of ['config.json', 'configuration_acestep_v15.py', 'silence_latent.pt']) {
            const src = path.join(refDir, fname);
            if (existsSync(src)) {
              copyFileSync(src, path.join(modelDir, fname));
              send({ status: 'progress', model, message: `Copied ${fname} from xl-sft` });
            }
          }
        }
      } catch (e) {
        console.error(`[Download] ${model}: its files could not be put in place:`, e);
        send({ status: 'error', model, message: `Downloaded, but its files could not be put in place: ${e instanceof Error ? e.message : e}` });
        return;
      }
      send({ status: 'done', model, message: 'Download complete' });
    } else {
      send({ status: 'error', model, message: `Download failed (exit ${code})` });
    }
  });
}
