// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';

it('looks for the datasets where the engine is, without run.sh to say so', async () => {
  for (const name of ['DATASETS_DIR', 'DATASETS_UPLOADS_DIR', 'ACESTEP_PATH']) vi.stubEnv(name, '');
  vi.resetModules();
  const { config } = await import('./index.js');
  expect(path.dirname(config.datasets.dir)).toBe(config.pipeline.aceStepDir);
  expect(existsSync(path.join(config.datasets.dir, '..', 'train.py'))).toBe(true);
  expect(config.datasets.uploadsDir).toBe(path.join(config.datasets.dir, 'uploads'));
  vi.unstubAllEnvs();
});
