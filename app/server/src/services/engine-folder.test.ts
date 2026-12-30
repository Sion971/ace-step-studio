// @vitest-environment node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { engineFolder } from './engine-folder.js';

afterEach(() => vi.unstubAllEnvs());

it('is the folder given, or the one beside app/, wherever the datasets are', () => {
  vi.stubEnv('ACESTEP_PATH', '/somewhere/engine');
  expect(engineFolder()).toBe(path.normalize('/somewhere/engine'));
  vi.stubEnv('ACESTEP_PATH', '');
  vi.stubEnv('DATASETS_DIR', '/elsewhere/datasets');
  expect(existsSync(path.join(engineFolder(), 'acestep', 'studio_api'))).toBe(true); // the model list looked in app/ACE-Step-1.5
});
