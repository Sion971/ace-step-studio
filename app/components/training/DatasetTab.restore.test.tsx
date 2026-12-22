// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Leaving the tab (to change the LM in Create, or for "Train the LoRA") unmounts it. It came back empty: the labels and
// edits not saved were still in the engine, out of reach, and loading the file again erased them.
const held = {
  status: 'held', datasetPath: '/d/v2.json', sampleCount: 3, sample: { index: 0, caption: 'TEST5C', filename: 'one.wav' },
  settings: { datasetName: 'v2', customTag: 'v2_Style', tagPosition: 'prepend', allInstrumental: false, genreRatio: 0 },
  dataframe: { headers: ['#', 'Filename'], data: [[0, 'one.wav'], [1, 'two.wav'], [2, 'three.wav']] },
};
let answerCurrent: (r: object) => void;
let failCurrent: (e: Error) => void;
const loadDataset = vi.fn(async (_path: string) => ({ ...held, sampleCount: 1, sample: { caption: 'from the file' } }));
const saveSample = vi.fn(async (_params: object) => ({ status: 'sample saved' }));
vi.mock('../../services/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/api')>();
  return { ...original, trainingApi: {
    ...original.trainingApi,
    currentDataset: vi.fn(() => new Promise((resolve, reject) => { answerCurrent = resolve; failCurrent = reject; })),
    loadDataset: (path: string) => loadDataset(path),
    saveSample: (params: object) => saveSample(params),
    getSamplePreview: vi.fn(async () => ({ caption: 'two' })),
  } };
});

import { DatasetTab } from './DatasetTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('dataset tab: coming back to it', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    loadDataset.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<DatasetTab token="tok" t={(k: string) => k} markStep={() => {}} />); });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  const values = () => [...container.querySelectorAll('input')].map((i) => i.value);
  const caption = () => (container.querySelector('input[placeholder="musicDescription"]') as HTMLInputElement)?.value;

  it('shows the dataset the engine holds, without reading the file again', async () => {
    await act(async () => { answerCurrent(held); });
    expect(caption()).toBe('TEST5C');
    expect(container.textContent).toContain('(1/3)');
    expect(container.textContent).toContain('three.wav');
    expect(values()).toContain('v2_Style');
    expect(values().filter((v) => v === '/d/v2.json').length).toBeGreaterThanOrEqual(2); // load, save and preprocess paths
    expect(loadDataset).not.toHaveBeenCalled();
  });

  it('stays empty when the engine holds nothing or is stopped', async () => {
    await act(async () => { answerCurrent({ sampleCount: 0, sample: { caption: '' } }); });
    expect(caption()).toBeUndefined();
    await act(async () => { root.render(<DatasetTab key="again" token="tok" t={(k: string) => k} markStep={() => {}} />); });
    await act(async () => { failCurrent(new Error('The engine is stopped')); });
    expect(caption()).toBeUndefined();
    expect(container.textContent).not.toContain('The engine is stopped');
  });

  it('does not cover a dataset loaded meanwhile', async () => {
    await act(async () => { button('loadDataset').click(); });
    await act(async () => { answerCurrent(held); });
    expect(caption()).toBe('from the file');
  });

  it('drops the message of the last saved sample when moving to another one', async () => {
    await act(async () => { answerCurrent(held); });
    await act(async () => { button('saveSample').click(); });
    expect(container.textContent).toContain('sample saved');
    await act(async () => { button('next').click(); });
    expect(container.textContent).not.toContain('sample saved');
  });
});
