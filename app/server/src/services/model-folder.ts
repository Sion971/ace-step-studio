// services/model-folder.ts
//
// Is this folder a model? One .safetensors is not enough: a tool stopped halfway or a download cut leaves some files of several.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** A model being written by a tool of the Tools tab (scripts/safe_save.py) or by merge-dit.py. */
export const isBeingWritten = (name: string): boolean => name.endsWith('.partial');

/** All the weights are there: one whole file, or every file its index names. An index that cannot be read hides nothing. */
export function hasWholeWeights(dir: string): boolean {
  if (isBeingWritten(path.basename(dir))) return false;
  try {
    const files = readdirSync(dir);
    if (!files.some((f) => f.endsWith('.safetensors'))) return false;
    if (files.includes('model.safetensors') || !files.includes('model.safetensors.index.json')) return true;
    return namedByIndex(path.join(dir, 'model.safetensors.index.json')).every((f) => existsSync(path.join(dir, f)));
  } catch {
    return false;
  }
}

function namedByIndex(index: string): string[] {
  try {
    const { weight_map } = JSON.parse(readFileSync(index, 'utf8')) as { weight_map?: Record<string, string> };
    return [...new Set(Object.values(weight_map ?? {}))];
  } catch {
    return [];
  }
}
