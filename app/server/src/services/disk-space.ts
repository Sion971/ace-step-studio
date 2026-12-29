// services/disk-space.ts
//
// Is there room for what a job is about to write? A merge or a training that fills the disk fails after its long wait, and takes the rest
// with it: the songs and the database have no room either. Asked before anything starts, or stops the engine.
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, statfsSync } from 'fs';
import path from 'path';
import type { TrainingParams } from './training-runner.js';

const GB = 1024 ** 3;
/** Left to the rest of the computer. */
const SPARE = GB;

/** The free space of the disk of a folder, there or not yet; undefined when it cannot be read. */
export function freeDiskBytes(dir: string): number | undefined {
  let probe = path.resolve(dir);
  while (!existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
  try {
    const { bavail, bsize } = statfsSync(probe);
    return Number(bavail) * Number(bsize);
  } catch {
    return undefined;
  }
}

/** What the files of a folder weigh. */
export function folderBytes(dir: string, deep = true): number {
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) bytes += deep ? folderBytes(full) : 0;
    else bytes += statSync(full, { throwIfNoEntry: false })?.size ?? 0;
  }
  return bytes;
}

export interface NoRoom { error: string; code: 'disk_full'; neededBytes: number; freeBytes: number }

/** null when `bytes` fit where `folder` is or will be. The half a job cut short left there (scripts/safe_save.py) is removed by the next. */
export function noRoomFor(bytes: number, folder: string, free: (dir: string) => number | undefined = freeDiskBytes): NoRoom | null {
  const freeBytes = free(folder);
  if (freeBytes === undefined) return null;
  const left = existsSync(`${folder}.partial`) ? folderBytes(`${folder}.partial`) : 0;
  const neededBytes = bytes + SPARE;
  if (freeBytes + left >= neededBytes) return null;
  const gb = (n: number) => `${(n / GB).toFixed(1)} GB`;
  return { error: `Not enough room on the disk of ${folder}: ${gb(neededBytes)} needed, ${gb(freeBytes)} free.`, code: 'disk_full', neededBytes, freeBytes };
}

interface Tensor { dtype: string; shape: number[] }

/** The tensors a .safetensors file says it holds, without reading them; null when it is not one. */
function tensorsOf(file: string): Record<string, Tensor> | null {
  const fd = openSync(file, 'r');
  try {
    const length = Buffer.alloc(8);
    if (readSync(fd, length, 0, 8, 0) < 8) return null;
    const size = Number(length.readBigUInt64LE());
    if (size > 100 * 1024 * 1024) return null;
    const header = Buffer.alloc(size);
    readSync(fd, header, 0, size, 8);
    const { __metadata__: _metadata, ...tensors } = JSON.parse(header.toString('utf8'));
    return tensors;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

const numbers = (t: Tensor) => t.shape.reduce((n, side) => n * side, 1);
const WHOLE_NUMBER_BYTES: Record<string, number> = { I64: 8, U64: 8, I32: 4, U32: 4, I16: 2, U16: 2, I8: 1, U8: 1, BOOL: 1 };

/** A model, or one file of it, once written in bf16 (scripts/bf16_convert.py). */
export function bf16Bytes(source: string): number {
  if (statSync(source).isDirectory()) return readdirSync(source).reduce((sum, name) => sum + bf16Bytes(path.join(source, name)), 0);
  const tensors = source.toLowerCase().endsWith('.safetensors') ? tensorsOf(source) : null;
  if (!tensors) return statSync(source).size;
  return Object.values(tensors).reduce((sum, t) => sum + numbers(t) * (WHOLE_NUMBER_BYTES[t.dtype] ?? 2), 0);
}

/** What each optimizer remembers for one weight of the LoRA, in bytes. */
const STATE_BYTES: Record<string, number> = { adamw8bit: 2, adamw: 8, adafactor: 1, prodigy: 16 };

/** One checkpoint of a LoRA training: the LoRA (4 bytes a weight), and what it takes to go on. A LoKr is small: not counted. */
export function checkpointBytes(p: TrainingParams, checkpointsDir: string): { adapter: number; state: number } {
  const variant = p.modelVariant ?? 'turbo';
  const model = [`acestep-v15-${variant.replace('_', '-')}`, variant].map((name) => path.join(checkpointsDir, name)).find((dir) => existsSync(dir));
  if (!model || p.adapterType === 'lokr') return { adapter: 0, state: 0 };
  const attention = p.attentionType === 'self' || p.attentionType === 'cross' ? p.attentionType : '(?:self|cross)';
  const aimedAt = new RegExp(`^decoder\\..*\\.${attention}_attn\\.[qkvo]_proj\\.weight$`);
  let weights = 0;
  for (const file of readdirSync(model).filter((f) => f.endsWith('.safetensors'))) {
    for (const [name, { shape }] of Object.entries(tensorsOf(path.join(model, file)) ?? {})) {
      if (aimedAt.test(name) && shape.length === 2) weights += (p.rank ?? 64) * (shape[0] + shape[1]);
    }
  }
  return { adapter: weights * 4, state: weights * (STATE_BYTES[p.optimizerType ?? 'adamw8bit'] ?? 8) };
}

/** All that a training writes from where it starts: none of its checkpoints is deleted on the way. */
export function trainingBytes(p: TrainingParams, checkpointsDir: string): number {
  const { adapter, state } = checkpointBytes(p, checkpointsDir);
  const every = Math.max(1, p.saveEvery ?? 10);
  const done = Number(/epoch_(\d+)/.exec(p.resumeCheckpoint ?? '')?.[1] ?? 0);
  const checkpoints = Math.max(0, Math.floor((p.epochs ?? 100) / every) - Math.floor(done / every));
  return checkpoints * (adapter + state) + adapter;
}

/** What a song of 4 minutes weighs at most, once prepared for the training. */
const PREPARED_SONG_BYTES = 25 * 1024 * 1024;

export function preparedBytes(datasetFile: string): number {
  try {
    return JSON.parse(readFileSync(datasetFile, 'utf8')).samples.length * PREPARED_SONG_BYTES;
  } catch {
    return 0; // the engine says what is wrong with it
  }
}
