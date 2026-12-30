// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(tmpdir(), 'leftovers-'));
vi.mock('../config/index.js', () => ({ config: { storage: { audioDir: path.join(root, 'audio') } } }));
const { removeLeftovers } = await import('./leftovers.js');
const { LocalStorageProvider } = await import('./storage/local.js');

const put = (rel: string, old = true) => {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'x');
  if (old) for (const f of [file, path.dirname(file)]) utimesSync(f, 1000, 1000);
};
const has = (rel: string) => existsSync(path.join(root, rel));
beforeEach(() => mkdirSync(root, { recursive: true }));
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('takes away what a crash left, and nothing else', async () => {
  const gone = ['loras/.hub-tmp-1/a.part', 'loras/.export-mine/a.safetensors', 'uploads/set/.upload-1.tmp', 'projects/u1/.upload-2.tmp', 'audio/u1/deleted.mp3.words.json'];
  const kept = ['loras/mine/adapter_model.safetensors', 'uploads/set/song.mp3', 'projects/u1/p.amss', 'audio/u1/song.mp3', 'audio/u1/song.mp3.words.json'];
  [...gone, ...kept].forEach((f) => put(f));
  put('uploads/set/.upload-now.tmp', false); // a song being sent
  mkdirSync(path.join(root, 'loras/.hub-tmp-now')); // a LoRA being installed
  const before = Date.now() - 60_000;
  await removeLeftovers({ loraDir: path.join(root, 'loras'), uploadsDir: path.join(root, 'uploads'), projectsDir: path.join(root, 'projects'), audioDir: path.join(root, 'audio') }, before);
  expect(gone.filter(has)).toEqual([]);
  expect(kept.filter(has)).toEqual(kept);
  expect([has('uploads/set/.upload-now.tmp'), has('loras/.hub-tmp-now')]).toEqual([true, true]);
});

it('a model a tool did not finish goes, not one being written at this moment, even by hand', async () => {
  put('checkpoints/xl-merge.partial/model.safetensors');
  put('checkpoints/org/x-bf16.partial/a.safetensors');
  put('checkpoints/xl/model.safetensors');
  put('checkpoints/now.partial/model.safetensors', false); // merge-dit.py in a terminal, started before the Studio
  utimesSync(path.join(root, 'checkpoints/now.partial'), 1000, 1000);
  await removeLeftovers({ loraDir: '/none', uploadsDir: '/none', projectsDir: '/none', audioDir: '/none', checkpointsDir: path.join(root, 'checkpoints') }, Date.now() + 5000);
  expect([has('checkpoints/xl-merge.partial'), has('checkpoints/org/x-bf16.partial'), has('checkpoints/xl/model.safetensors'), has('checkpoints/now.partial/model.safetensors')])
    .toEqual([false, false, true, true]);
});

it('a folder that is not there is no trouble', async () => {
  await removeLeftovers({ loraDir: '/none', uploadsDir: '/none', projectsDir: '/none', audioDir: '/none' });
});

it('the words heard in a song go with it', async () => {
  put('audio/a.mp3');
  put('audio/a.mp3.words.json');
  await new LocalStorageProvider().delete('a.mp3');
  expect([has('audio/a.mp3'), has('audio/a.mp3.words.json')]).toEqual([false, false]);
});
