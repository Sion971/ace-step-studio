// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

// The reason of a failed training was only in its log.
const status = { state: 'error', message: 'failed', epoch: 0, totalEpochs: 10, metrics: [], log: 'log', lastError: 'CUDA out of memory' };
vi.mock('../../services/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/api')>();
  return { ...original, trainingApi: {
    ...original.trainingApi,
    trainingStatus: vi.fn(async () => status),
    startTraining: vi.fn(async () => { throw Object.assign(new Error('raw'), { code: 'resume_checkpoint' }); }),
  } };
});

import { TrainTab } from './TrainTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

it('says why a training failed, and why one does not start', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => { root.render(<TrainTab token="tok" t={(k: string) => k} markStep={() => {}} />); });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('CUDA out of memory');
  await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('startTraining'))!.click(); });
  expect(container.textContent).toContain('trainResumeCheckpoint');
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
