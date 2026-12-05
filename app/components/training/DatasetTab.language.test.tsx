// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatasetTab } from './DatasetTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Each t knows only the language it was made for, like the one the I18n provider hands out.
const tFor = (lang: string) => (k: string) => `${lang}:${k}`;
const markStep = () => {}; // stable, as TrainingPanel's is

describe('dataset tab after a language change', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const loaded = { status: 'ok', dataframe: { headers: [], data: [] }, sampleCount: 1, sample: null, settings: { datasetName: 'old' } };
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('preprocess')
      ? new Promise(() => {}) // the server works on: the first message stays
      : Promise.resolve({ ok: true, status: 200, json: async () => loaded })));
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  // Break: drop t from handlePreprocess's dependencies in DatasetTab.
  it('says preprocessing has started in the language chosen since', async () => {
    await act(async () => { root.render(<DatasetTab token="tok" t={tFor('en')} markStep={markStep} />); });
    const pathInput = container.querySelector('input[placeholder="./datasets/my_dataset.json"]') as HTMLInputElement;
    await act(async () => { (pathInput.nextElementSibling as HTMLButtonElement).click(); }); // a dataset loaded: the preprocess box shows
    await act(async () => { root.render(<DatasetTab token="tok" t={tFor('fr')} markStep={markStep} />); });
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'fr:preprocess')!;
    expect(button).toBeTruthy();
    await act(async () => { button.click(); });
    const status = button.nextElementSibling as HTMLElement;
    expect(status.textContent).toBe('fr:preprocessing');
  });
});
