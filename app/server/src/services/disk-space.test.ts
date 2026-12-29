// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bf16Bytes, checkpointBytes, folderBytes, noRoomFor, trainingBytes } from './disk-space.js';

const GB = 1024 ** 3;
let root = '';
const weights = (rel: string, tensors: Record<string, { dtype: string; shape: number[] }>, tail = 0) => {
  const header = Buffer.from(JSON.stringify({ __metadata__: { format: 'pt' }, ...Object.fromEntries(Object.entries(tensors).map(([k, v]) => [k, { ...v, data_offsets: [0, 0] }])) }));
  const length = Buffer.alloc(8);
  length.writeBigUInt64LE(BigInt(header.length));
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, Buffer.concat([length, header, Buffer.alloc(tail)]));
  return file;
};
beforeAll(() => { root = mkdtempSync(path.join(tmpdir(), 'room-')); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('is there room', () => {
  it('leaves 1 GB to the rest of the computer, and says how much is needed', () => {
    expect(noRoomFor(9 * GB, '/models', () => 10 * GB)).toBeNull();
    expect(noRoomFor(9.5 * GB, '/models', () => 10 * GB)).toEqual({
      error: 'Not enough room on the disk of /models: 10.5 GB needed, 10.0 GB free.', code: 'disk_full', neededBytes: 10.5 * GB, freeBytes: 10 * GB,
    });
  });
  it('lets the job go when the free space cannot be read', () => {
    expect(noRoomFor(1e15, '/models', () => undefined)).toBeNull();
  });
  it('reads the disk of a folder that does not exist yet', () => {
    expect(noRoomFor(0, path.join(root, 'not/yet'))).toBeNull();
    expect(noRoomFor(1e18, path.join(root, 'not/yet'))?.freeBytes).toBeGreaterThan(0);
  });
  it('counts what a job cut short left at the same place, which is removed first', () => {
    mkdirSync(path.join(root, 'out.partial/sub'), { recursive: true });
    writeFileSync(path.join(root, 'out.partial/sub/a'), Buffer.alloc(5000));
    expect(noRoomFor(1000, path.join(root, 'out'), () => GB - 4000)).toBeNull();
    expect(noRoomFor(1000, path.join(root, 'out2'), () => GB - 4000)).not.toBeNull();
  });
});

describe('what a job writes', () => {
  it('a model in bf16: two bytes for each number, whole numbers as they are', () => {
    weights('model/a.safetensors', { w: { dtype: 'F32', shape: [1000, 10] }, h: { dtype: 'F16', shape: [100] }, i: { dtype: 'I64', shape: [3] } }, 40_000);
    weights('model/sub/b.safetensors', { v: { dtype: 'BF16', shape: [50] } });
    writeFileSync(path.join(root, 'model/config.json'), 'x'.repeat(7));
    expect(bf16Bytes(path.join(root, 'model'))).toBe(20_000 + 200 + 24 + 100 + 7);
    expect(bf16Bytes(path.join(root, 'model/a.safetensors'))).toBe(20_224);
  });
  it('a file that is not a safetensors counts whole', () => {
    mkdirSync(path.join(root, 'odd'));
    writeFileSync(path.join(root, 'odd/x.safetensors'), 'hello world');
    expect(bf16Bytes(path.join(root, 'odd'))).toBe(11);
    expect(folderBytes(path.join(root, 'odd'))).toBe(11);
  });

  const proj = (q: string, a: number, b: number) => ({ [q]: { dtype: 'F32', shape: [a, b] } });
  it('a checkpoint: the LoRA of the layers aimed at, and what the optimizer remembers', () => {
    weights('ck/acestep-v15-xl-turbo/model.safetensors', {
      ...proj('decoder.layers.0.self_attn.q_proj.weight', 200, 100), ...proj('decoder.layers.0.cross_attn.o_proj.weight', 100, 300),
      ...proj('decoder.layers.0.mlp.up_proj.weight', 900, 900), ...proj('encoder.layers.0.self_attn.q_proj.weight', 900, 900),
    });
    const dir = path.join(root, 'ck');
    const lora = (over = {}) => checkpointBytes({ modelVariant: 'xl_turbo', rank: 10, optimizerType: 'adamw', ...over }, dir);
    const both = 10 * 300 + 10 * 400;
    expect(lora()).toEqual({ adapter: both * 4, state: both * 8 });
    expect(lora({ optimizerType: undefined })).toEqual({ adapter: both * 4, state: both * 2 }); // adamw8bit
    expect(lora({ attentionType: 'self' })).toEqual({ adapter: 3000 * 4, state: 3000 * 8 });
    expect(lora({ modelVariant: 'acestep-v15-xl-turbo' })).toEqual(lora());
    expect(lora({ modelVariant: 'unknown' })).toEqual({ adapter: 0, state: 0 });
    expect(lora({ adapterType: 'lokr' })).toEqual({ adapter: 0, state: 0 }); // small: no estimate
  });
  it('a training: one checkpoint every N epochs still to come, and the LoRA at the end', () => {
    const p = { modelVariant: 'xl_turbo', rank: 10, optimizerType: 'adamw' as const, epochs: 100, saveEvery: 30 };
    const [adapter, state] = [7000 * 4, 7000 * 8];
    expect(trainingBytes(p, path.join(root, 'ck'))).toBe(3 * (adapter + state) + adapter);
    expect(trainingBytes({ ...p, resumeCheckpoint: './lora_output/checkpoints/epoch_60_loss_0.5' }, path.join(root, 'ck'))).toBe(1 * (adapter + state) + adapter);
  });
});
