// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Two quick clicks on "Next" ask for samples 2 and 3; the answers may come back in the other order. The tab showed
// "3" with the fields of sample 2, and "Save sample" then wrote sample 2's caption, lyrics... into sample 3.
const pending = new Map<number, (sample: Record<string, unknown> | null) => void>();
const failing = new Map<number, (error: Error) => void>();
const saveSample = vi.fn(async (_params: Record<string, unknown>) => ({ status: 'saved' }));
vi.mock('../../services/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/api')>();
  return {
    ...original,
    trainingApi: {
      ...original.trainingApi,
      loadDataset: vi.fn(async () => ({ sampleCount: 5, sample: { caption: 'one', filename: 'one.wav' }, status: 'loaded' })),
      getSamplePreview: vi.fn((idx: number) => new Promise((resolve, reject) => { pending.set(idx, resolve); failing.set(idx, reject); })),
      saveSample: (params: Record<string, unknown>) => saveSample(params),
    },
  };
});

import { DatasetTab } from './DatasetTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('dataset tab: moving between samples', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    pending.clear();
    failing.clear();
    saveSample.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  const caption = () => (container.querySelector('input[placeholder="musicDescription"]') as HTMLInputElement).value;

  it('names the buttons and the languages in the interface language', async () => {
    await act(async () => { root.render(<DatasetTab token="tok" t={(k: string) => `fr:${k}`} markStep={() => {}} />); });
    await act(async () => { button('fr:loadDataset').click(); });
    expect(button('fr:previous')).toBeTruthy();
    expect(button('fr:next')).toBeTruthy();
    const options = [...container.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toContain('fr:vocalEnglish');
    expect(options).toContain('fr:instrumental');
    expect(options).not.toContain('English');
  });

  it('asks before leaving a sample with changes not saved, and stays if the user says no', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await act(async () => { root.render(<DatasetTab token="tok" t={(k: string) => k} markStep={() => {}} />); });
    await act(async () => { button('loadDataset').click(); });
    const input = container.querySelector('input[placeholder="musicDescription"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'one, edited');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button('next').click(); });
    expect(confirm).toHaveBeenCalledWith('unsavedSampleConfirm');
    expect(pending.size).toBe(0);
    expect(container.textContent).toContain('(1/5)');
    confirm.mockReturnValue(true);
    await act(async () => { button('next').click(); });
    expect([...pending.keys()]).toEqual([1]);
  });

  it('moves without asking when nothing was changed, or once the changes are saved', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await act(async () => { root.render(<DatasetTab token="tok" t={(k: string) => k} markStep={() => {}} />); });
    await act(async () => { button('loadDataset').click(); });
    await act(async () => { button('next').click(); });
    await act(async () => { pending.get(1)!({ caption: 'two' }); });
    const input = container.querySelector('input[placeholder="musicDescription"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'two, edited');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button('saveSample').click(); });
    await act(async () => { button('next').click(); });
    expect(confirm).not.toHaveBeenCalled();
    expect([...pending.keys()]).toEqual([1, 2]);
  });

  it('a late answer for a sample left behind does not replace the one shown, and is not saved under its number', async () => {
    await act(async () => { root.render(<DatasetTab token="tok" t={(k: string) => k} markStep={() => {}} />); });
    await act(async () => { button('loadDataset').click(); });
    expect(caption()).toBe('one');

    await act(async () => { button('next').click(); }); // asks for sample 2 (index 1)
    await act(async () => { button('next').click(); }); // asks for sample 3 (index 2)
    expect([...pending.keys()]).toEqual([1, 2]);
    await act(async () => { pending.get(2)!({ caption: 'three', filename: 'three.wav' }); });
    await act(async () => { pending.get(1)!({ caption: 'two', filename: 'two.wav' }); }); // late
    expect(container.textContent).toContain('(3/5)');
    expect(caption()).toBe('three');

    await act(async () => { button('saveSample').click(); });
    expect(saveSample).toHaveBeenCalledWith(expect.objectContaining({ sampleIdx: 2, caption: 'three' }));
  });

  it('a sample that fails to load leaves the one shown, number included, and nothing is saved under the wrong number', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { root.render(<DatasetTab token="tok" t={(k: string) => k} markStep={() => {}} />); });
    await act(async () => { button('loadDataset').click(); });
    await act(async () => { button('next').click(); });
    expect(button('saveSample').disabled).toBe(true); // while sample 2 loads, its number shows over sample 1's fields
    await act(async () => { failing.get(1)!(new Error('network')); });
    expect(container.textContent).toContain('(1/5)');
    expect(caption()).toBe('one');
    expect(button('saveSample').disabled).toBe(false);
    await act(async () => { button('saveSample').click(); });
    expect(saveSample).toHaveBeenCalledWith(expect.objectContaining({ sampleIdx: 0, caption: 'one' }));

    await act(async () => { button('next').click(); });
    await act(async () => { pending.get(1)!(null); }); // an empty answer: the same
    expect(container.textContent).toContain('(1/5)');
  });
});
