// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The training tab always proposed the default tensor folder, even right after a preprocessing into another one, and went
// back to it each time the tab was left: a training could start on old tensors without a word.
const idle = { state: 'idle', message: '', epoch: 0, totalEpochs: 0, metrics: [], log: '' };
const loadTensors = vi.fn(async (dir: string) => ({ status: `3 samples in ${dir}` }));
const preprocess = vi.fn(async (_params: object) => ({ status: 'done', message: 'done' }));
vi.mock('../../services/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/api')>();
  return { ...original, trainingApi: {
    ...original.trainingApi,
    trainingStatus: vi.fn(async () => idle),
    startTraining: vi.fn(async () => ({})),
    updateSettings: vi.fn(async () => ({ success: true })),
    currentDataset: vi.fn(async () => ({ status: 'held', datasetPath: '/d/v2.json', sampleCount: 1, sample: { index: 0, caption: 'one' },
      settings: { datasetName: 'v2' }, dataframe: { headers: [], data: [] } })),
    loadTensors: (dir: string) => loadTensors(dir),
    preprocess: (params: object) => preprocess(params),
  } };
});

import { DatasetTab } from './DatasetTab';
import { TrainTab } from './TrainTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const DEFAULT = './datasets/preprocessed_tensors';

describe('tensor folder, from the preprocessing to the training', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    localStorage.clear();
    loadTensors.mockClear();
    preprocess.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

  const props = { token: 'tok', t: (k: string) => k, markStep: () => {} };
  const open = (tab: 'dataset' | 'train') => act(async () => { root.render(tab === 'dataset' ? <DatasetTab {...props} /> : <TrainTab {...props} />); });
  const input = (value: string) => [...container.querySelectorAll('input')].find((i) => i.value === value) as HTMLInputElement;
  const type = (field: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const click = (label: string) => act(async () => {
    ([...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement).click();
  });

  it('proposes the default folder at first, and reads nothing', async () => {
    await open('train');
    expect(input(DEFAULT)).toBeDefined();
    expect(loadTensors).not.toHaveBeenCalled();
  });

  it('proposes the folder just preprocessed, with what it holds, in both tabs', async () => {
    await open('dataset');
    await type(input(DEFAULT), './datasets/v2');
    await click('preprocess');
    expect(preprocess).toHaveBeenCalledOnce();
    await open('train');
    expect(input('./datasets/v2')).toBeDefined();
    expect(container.textContent).toContain('3 samples in ./datasets/v2');
    await open('dataset');
    expect(input('./datasets/v2')).toBeDefined();
  });

  // The "Load" button and the preprocessing need the engine: a folder typed while it starts, or not loaded at all, was lost.
  it('keeps a folder typed in the training tab, without the "Load" click', async () => {
    await open('train');
    await type(input(DEFAULT), './datasets/other');
    await open('dataset');
    await open('train');
    expect(input('./datasets/other')).toBeDefined();
  });

  it('keeps it when the engine cannot read it yet', async () => {
    loadTensors.mockRejectedValueOnce(new Error('The engine is starting'));
    await open('train');
    await type(input(DEFAULT), './datasets/other');
    await click('load');
    expect(container.textContent).toContain('The engine is starting');
    await open('dataset');
    await open('train');
    expect(input('./datasets/other')).toBeDefined();
    expect(container.textContent).toContain('3 samples in ./datasets/other');
  });

  it('keeps the output folder typed in the dataset tab', async () => {
    await open('dataset');
    await type(input(DEFAULT), './datasets/v2');
    await open('train');
    expect(input('./datasets/v2')).toBeDefined();
  });

  it('proposes the default folder again once the field is emptied', async () => {
    await open('train');
    await type(input(DEFAULT), './datasets/other');
    await type(input('./datasets/other'), '');
    await open('dataset');
    await open('train');
    expect(input(DEFAULT)).toBeDefined();
  });
});
