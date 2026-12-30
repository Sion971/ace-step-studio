// services/installed-models.ts: the models of the menus, those the Studio knows and those found on the disk.
import path from 'path';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { isKnownDitModel } from '../../../shared/models.js';
import { engineFolder } from './engine-folder.js';
import { loaded } from './loaded-models.js';
import { LISTED_DIT_MODELS, LISTED_LM_MODELS } from './model-downloads.js';
import { hasWholeWeights, isBeingWritten } from './model-folder.js';

/** `activeModel`: the one the engine says it runs, when it answers. */
export function listModels(activeModel: string | null) {
  const checkpointsDir = path.join(engineFolder(), 'checkpoints');

  // All known DiT models from Gradio's model_downloader.py registry:
  // - MAIN_MODEL_COMPONENTS includes "acestep-v15-turbo" (bundled with main download)
  // - SUBMODEL_REGISTRY includes the rest (separate HuggingFace repos, auto-downloaded on init)
  // The models the Studio offers (2B and XL), from model-downloads.ts, where each one also has its download source.
  // A copy: the scan of the disk below adds whatever else it finds there.
  const ALL_DIT_MODELS = [...LISTED_DIT_MODELS];

  // Check which models are downloaded (exist on disk)
  // Matches Gradio's handler.py check_model_exists() and get_available_acestep_v15_models()
  const downloaded = new Set<string>();
  // Un dossier vide ou incomplet (telechargement interrompu, outil arrete) ne compte pas : services/model-folder.ts.
  const isVaeFolder = (dir: string): boolean => {
    try {
      const cfg = JSON.parse(readFileSync(path.join(dir, 'config.json'), 'utf8')) as { _class_name?: unknown };
      return cfg._class_name === 'AutoencoderOobleck';
    } catch { return false; }
  };
  for (const model of ALL_DIT_MODELS) {
    const modelPath = path.join(checkpointsDir, model);
    try {
      if (existsSync(modelPath) && statSync(modelPath).isDirectory() && hasWholeWeights(modelPath)) {
        downloaded.add(model);
      }
    } catch { /* skip */ }
  }

  // Scan for any additional models on disk not in the registry
  // Detects: user-converted (BF16), merged, community, or LoRA-trained models
  try {
    for (const entry of readdirSync(checkpointsDir)) {
      const entryPath = path.join(checkpointsDir, entry);
      try {
        if (!statSync(entryPath).isDirectory()) continue;
        // Skip known non-model dirs (LM models, VAE, embeddings), and any VAE variant (ScragVAE, a copy of it under
        // another name): its config.json names the VAE class, AutoencoderOobleck.
        if (entry.startsWith('acestep-5Hz-lm-') || entry === 'vae' || entry.startsWith('Qwen')) continue;
        if (isVaeFolder(entryPath)) continue;
        if (hasWholeWeights(entryPath)) {
          downloaded.add(entry);
          if (!ALL_DIT_MODELS.includes(entry)) {
            ALL_DIT_MODELS.push(entry);
          }
        }
      } catch { /* skip unreadable entries */ }
    }
    // Also scan nested dirs (e.g. marcorez8/acestep-v15-xl-turbo-bf16)
    for (const entry of readdirSync(checkpointsDir)) {
      const entryPath = path.join(checkpointsDir, entry);
      try {
        if (!statSync(entryPath).isDirectory() || isBeingWritten(entry)) continue;
        // Check for nested model folders (HuggingFace org/repo style)
        for (const sub of readdirSync(entryPath)) {
          const subPath = path.join(entryPath, sub);
          if (!statSync(subPath).isDirectory()) continue;
          if (hasWholeWeights(subPath)) {
            const fullName = `${entry}/${sub}`;
            downloaded.add(fullName);
            if (!ALL_DIT_MODELS.includes(fullName)) {
              ALL_DIT_MODELS.push(fullName);
            }
          }
        }
      } catch { /* skip */ }
    }
  } catch { /* checkpoints dir may not exist */ }

  const models = ALL_DIT_MODELS.map(name => ({
    name,
    is_active: name === activeModel || name === loaded.dit,
    is_preloaded: downloaded.has(name),
    // Neither upstream's nor published by the Studio: the menu marks it.
    is_custom: !isKnownDitModel(name),
  }));

  // Sort: active first, then downloaded, then alphabetical
  models.sort((a, b) => {
    if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
    if (a.is_preloaded !== b.is_preloaded) return a.is_preloaded ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  // The language models, for the selector of the LM: what is on the disk (a folder with its config and weights), so that the interface can offer to download the rest.
  const lmOnDisk = (name: string): boolean => {
    try {
      const dir = path.join(checkpointsDir, name);
      return existsSync(path.join(dir, 'config.json')) && hasWholeWeights(dir);
    } catch { return false; }
  };
  const lmNames = [...LISTED_LM_MODELS];
  try {
    for (const entry of readdirSync(checkpointsDir)) if (entry.startsWith('acestep-5Hz-lm-') && !lmNames.includes(entry)) lmNames.push(entry);
  } catch { /* checkpoints dir may not exist */ }
  const lm_models = lmNames.map(name => ({ name, is_preloaded: lmOnDisk(name) }));

  return { models, lm_models };
}
