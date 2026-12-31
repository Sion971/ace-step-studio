// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

// A double click started the training twice: the second one ended on an error, the engine having been stopped two times.
let started!: () => void;
const startTraining = vi.hoisted(() => vi.fn());
startTraining.mockImplementation(() => new Promise<object>((resolve) => { started = () => resolve({}); }));
vi.mock('../../services/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/api')>();
  return { ...original, trainingApi: {
    ...original.trainingApi,
    trainingStatus: vi.fn(async () => ({ state: 'idle', message: '', epoch: 0, totalEpochs: 10, metrics: [], log: '' })),
    startTraining,
  } };
});

import { TrainTab } from './TrainTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

it('starts once, however fast the button is clicked, and can start again once answered', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => { root.render(<TrainTab token="tok" t={(k: string) => k} markStep={() => {}} />); });
  const button = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('startTraining'))!;
  await act(async () => { button().click(); button().click(); });
  expect(startTraining).toHaveBeenCalledTimes(1);
  expect(button().disabled).toBe(true);
  await act(async () => { started(); });
  expect(button().disabled).toBe(false); // the status says "idle" here
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
