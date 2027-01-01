// services/lora-export.ts
//
// Export of a trained LoRA: a plain copy of the `final` folder (or, failing that, of the newest `checkpoints/epoch_N`). It used to go through
// the Gradio engine, which is stopped while a LoRA trains ("Free VRAM") and answered "Connection errored out" right when the user wanted to
// export. Copying files needs no engine.
//
// The copy is also listed in the LoRA menu with what the Studio recorded when the run started (trigger word, base model, adapter, size): a
// lora_hub.json is written next to the weights (see training-info.ts). Without a path, the export is named after the dataset.
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { cp, mkdir, rename, rm } from 'fs/promises';
import path from 'path';
import { RESERVED_NAMES, TRAINED_LORA_SOURCE, autoExportName, loadTrainingInfo, trainingInfoIsCurrent, writeTrainedLoraRecord } from './training-info.js';

/** A problem the user can fix (bad path, nothing trained yet): reported as HTTP 400, not as a server fault. */
export class LoraExportError extends Error {}

function isInside(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function resolveInside(baseDir: string, value: string, label: string): string {
  const abs = path.isAbsolute(value) ? path.resolve(value) : path.resolve(baseDir, value);
  if (!isInside(baseDir, abs)) {
    throw new LoraExportError(`${label} must stay inside the ACE-Step folder (${baseDir}): ${abs}`);
  }
  return abs;
}

function hasFiles(dir: string): boolean {
  try {
    return statSync(dir).isDirectory() && readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

// A disk holds 255 bytes per name, and the copy is called ".export-<name>" until it is whole.
const MAX_NAME_BYTES = 255 - '.export-'.length;

function refuseLongName(baseDir: string, destination: string): void {
  if (path.relative(baseDir, destination).split(path.sep).some((name) => Buffer.byteLength(name) > MAX_NAME_BYTES)) {
    throw new LoraExportError(`The export name is too long: ${MAX_NAME_BYTES} characters at most (an accented letter counts for two)`);
  }
}

/** The folder holding the trained adapter: `final`, else the newest `checkpoints/epoch_N`. */
export function findTrainedLora(loraDir: string): string {
  const finalDir = path.join(loraDir, 'final');
  if (hasFiles(finalDir)) return finalDir;

  const checkpointsDir = path.join(loraDir, 'checkpoints');
  let epochs: { name: string; n: number }[] = [];
  try {
    epochs = readdirSync(checkpointsDir)
      .map((name) => ({ name, m: /^epoch_(\d+)/.exec(name) }))
      .filter((e) => e.m && hasFiles(path.join(checkpointsDir, e.name)))
      .map((e) => ({ name: e.name, n: Number(e.m![1]) }));
  } catch {
    /* no checkpoints folder */
  }
  if (epochs.length === 0) {
    throw new LoraExportError(`No trained LoRA found in ${loraDir} (expected a "final" folder or "checkpoints/epoch_N")`);
  }
  epochs.sort((a, b) => a.n - b.n);
  return path.join(checkpointsDir, epochs[epochs.length - 1].name);
}

/** The start of the training a folder was exported from, when the Studio exported it. */
function exportedRun(folder: string): string | null {
  try {
    const record = JSON.parse(readFileSync(path.join(folder, 'lora_hub.json'), 'utf8'));
    return record.source === TRAINED_LORA_SOURCE ? record.training?.trainedAt ?? null : null;
  } catch {
    return null;
  }
}

/**
 * An export replaces nothing but an earlier export of the same training. It used to empty its destination first: "./checkpoints" deleted
 * every model, "./datasets" the datasets, and a name already taken the LoRA that had it. The training's own folders are refused by name,
 * there or not.
 */
function refuseTakenPlace(destination: string, loraDirs: string[], run: string | null): void {
  for (const dir of loraDirs) {
    const first = path.relative(dir, destination).split(path.sep)[0].toLowerCase();
    if (RESERVED_NAMES.has(first)) throw new LoraExportError(`"${first}" is a folder of the training itself; choose another name`);
  }
  if (!existsSync(destination) || (run && exportedRun(destination) === run)) return;
  if (!statSync(destination).isDirectory() || hasFiles(destination)) {
    throw new LoraExportError(`${destination} already exists; choose another name, or delete it first`);
  }
}

/** Can a run of this kind go on from `given` (a checkpoint folder, or a file of it)? */
export function isCheckpointOf(given: string, adapterType: 'lora' | 'lokr'): boolean {
  const files = adapterType === 'lokr' ? [LOKR_FILE] : [PEFT_FILE, 'adapter_model.bin', `adapter/${PEFT_FILE}`, 'adapter/adapter_model.bin'];
  const dir = statSync(given, { throwIfNoEntry: false })?.isFile() ? path.dirname(given) : given;
  return files.some((file) => existsSync(path.join(dir, file)));
}

export interface LoraExportOptions {
  /** The ACE-Step folder: relative paths are resolved against it and nothing outside it is touched. */
  baseDir: string;
  /** Blank: a name is made from the dataset and the adapter, inside the LoRA output folder. */
  exportPath?: string;
  loraOutputDir?: string;
}

export interface LoraExportResult {
  source: string;
  destination: string;
  /** True when the copy sits directly in the LoRA menu's folder (ACE-Step-1.5/lora_output): the menu lists nothing else. */
  inMenuFolder: boolean;
  /** True when the training details were recorded, so the LoRA menu shows its trigger word and base model. */
  listed: boolean;
  /** True when the last training of the folder made no final LoRA (failed, stopped, paused): the copy is of an earlier one. */
  earlier: boolean;
}

const PEFT_FILE = 'adapter_model.safetensors';
const LOKR_FILE = 'lokr_weights.safetensors';

/**
 * The trainer writes into one shared `final` folder, so a LoRA run leaves a LoKr's weights behind (and the other way round). Copied as they are,
 * they end up in the wrong export - and since the engine prefers lokr_weights.safetensors, a "LoRA" folder would silently load an old LoKr.
 * The adapter type comes from what the Studio recorded; without a record, from whichever weights file is newer. Unknown: nothing is left out.
 */
export function staleFilesFor(sourceDir: string, recordedType: 'lora' | 'lokr' | null): Set<string> {
  let type = recordedType;
  if (!type) {
    try {
      const peft = statSync(path.join(sourceDir, PEFT_FILE)).mtimeMs;
      const lokr = statSync(path.join(sourceDir, LOKR_FILE)).mtimeMs;
      type = lokr > peft ? 'lokr' : 'lora';
    } catch {
      return new Set();
    }
  }
  return new Set(type === 'lokr' ? [PEFT_FILE, 'adapter_config.json'] : [LOKR_FILE]);
}

export async function exportLora(opts: LoraExportOptions): Promise<LoraExportResult> {
  const baseDir = path.resolve(opts.baseDir);
  const loraDir = resolveInside(baseDir, (opts.loraOutputDir ?? '').trim() || './lora_output', 'LoRA output folder');
  const source = findTrainedLora(loraDir);

  const recorded = loadTrainingInfo(loraDir);
  const info = recorded && trainingInfoIsCurrent(recorded, source) ? recorded : null;

  // The LoRA menu lists ACE-Step-1.5/lora_output only. A name without a slash, or no name at all, goes there whatever the training folder is
  // (a run trained into ./lora_output_lot1 used to be exported next to it, out of the menu); a path with a slash is taken as typed.
  const menuDir = path.join(baseDir, 'lora_output');
  const requested = (opts.exportPath ?? '').trim();
  const isPlainName = requested !== '' && !/[\\/]/.test(requested) && requested !== '.' && requested !== '..' && requested !== 'lora_output';
  const destination = isPlainName
    ? path.join(menuDir, requested)
    : requested
      ? resolveInside(baseDir, requested, 'Export path')
      : path.join(menuDir, autoExportName(menuDir, info));

  if (isInside(destination, source) || isInside(source, destination)) {
    throw new LoraExportError('The export path would overwrite the trained LoRA itself; choose another folder');
  }
  refuseLongName(baseDir, destination);
  refuseTakenPlace(destination, [menuDir, loraDir], info?.startedAt ?? null);

  await mkdir(path.dirname(destination), { recursive: true });
  const stale = staleFilesFor(source, info?.adapterType ?? null);
  const partial = path.join(path.dirname(destination), `.export-${path.basename(destination)}`); // takes the name once whole
  try {
    await rm(partial, { recursive: true, force: true });
    await cp(source, partial, {
      recursive: true,
      filter: (file) => path.dirname(file) !== source || !stale.has(path.basename(file)),
    });
    if (info) writeTrainedLoraRecord(partial, info, path.basename(destination));
    await rm(destination, { recursive: true, force: true }); // empty, or the same training
    await rename(partial, destination);
  } catch (error) {
    await rm(partial, { recursive: true, force: true });
    throw error;
  }
  return { source, destination, inMenuFolder: path.dirname(destination) === menuDir, listed: info !== null, earlier: recorded !== null && info === null };
}
