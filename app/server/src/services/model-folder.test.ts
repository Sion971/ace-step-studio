// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasWholeWeights } from './model-folder.js';

const folder = (name: string, files: Record<string, string>) => {
  const dir = path.join(mkdtempSync(path.join(os.tmpdir(), 'model-folder-')), name);
  mkdirSync(dir);
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text);
  return dir;
};
const index = JSON.stringify({ weight_map: { a: 'model-00001-of-00002.safetensors', b: 'model-00002-of-00002.safetensors' } });

describe('a folder is a model once all its weights are there', () => {
  it.each([
    ['one file', { 'model.safetensors': '' }, true],
    ['every file of the index', { 'model.safetensors.index.json': index, 'model-00001-of-00002.safetensors': '', 'model-00002-of-00002.safetensors': '' }, true],
    ['a file of the index is missing (tool stopped, download cut)', { 'model.safetensors.index.json': index, 'model-00001-of-00002.safetensors': '' }, false],
    ['one whole file beside the index of a former cut', { 'model.safetensors.index.json': index, 'model.safetensors': '' }, true],
    ['an index that cannot be read hides nothing', { 'model.safetensors.index.json': '{', 'model-00001-of-00002.safetensors': '' }, true],
    ['no weights', { 'config.json': '{}' }, false],
  ])('%s', (_what, files, whole) => {
    expect(hasWholeWeights(folder('m', files as Record<string, string>))).toBe(whole);
  });

  it('not while a tool is writing it, nor when it does not exist', () => {
    expect(hasWholeWeights(folder('m.partial', { 'model.safetensors': '' }))).toBe(false);
    expect(hasWholeWeights('/no/such')).toBe(false);
  });
});
