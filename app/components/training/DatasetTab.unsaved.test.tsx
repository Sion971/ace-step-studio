// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// "Preprocess" and "Save the dataset" work on what the engine holds: what was only on screen was left out without a word.
const held = {
  status: 'held', datasetPath: '/d/v2.json', sampleCount: 2,
  sample: { index: 0, caption: 'one', filename: 'one.wav', lyrics: '[Instrumental]', instrumental: true, language: 'instrumental' },
  settings: { datasetName: 'v2', customTag: '', tagPosition: 'prepend', allInstrumental: true, genreRatio: 0 },
  dataframe: { headers: ['#', 'Filename', 'Duration'], data: [[0, 'one.wav', '60.0s'], [1, 'two.wav', '61.0s']] },
};
const { calls, said } = vi.hoisted(() => {
  const calls: Array<[string, any]> = [];
  return { calls, said: (name: string, answer: (p: any) => object) => async (p: any) => { calls.push([name, p]); return answer(p); } };
});
let sampleStatus = '✅ Updated';
let saveStatus = 'saved';
let refused = false;
let unsaved = false;
let leftOut: string[] = [];
let cut: string[] = [];
let undescribed: string[] = [];
let noLanguage: string[] = [];
let wordless: string[] = [];
vi.mock('../../services/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/api')>();
  return { ...original, trainingApi: {
    ...original.trainingApi,
    currentDataset: async () => ({ ...held, unsaved }),
    autoLabel: said('label', () => { if (refused) throw new Error('refused'); return { status: 'labelled' }; }),
    loadDataset: said('load', () => ({ ...held, sample: { ...held.sample, caption: 'of the other file' } })),
    updateSettings: said('settings', () => ({ success: true })),
    saveSample: said('sample', () => ({ status: sampleStatus })),
    saveDataset: said('save', (p) => ({ status: saveStatus, path: p.savePath })),
    preprocess: said('preprocess', () => ({ status: 'done', message: 'done', leftOut, cut, undescribed, noLanguage, wordless })),
    getSamplePreview: said('preview', () => ({ ...held.sample, caption: 'read again' })),
  } };
});

import { DatasetTab } from './DatasetTab';
import { VOCAL_LANGUAGE_KEYS } from '../VocalSettings';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('dataset tab: what is not saved yet', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    sampleStatus = '✅ Updated';
    refused = false;
    unsaved = false;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<DatasetTab token="tok" t={(k: string) => (k === 'errorWith' ? '{{message}}' : k === 'preprocessLeftOut' ? 'left out: {{count}} ({{names}})' : k === 'preprocessCut' ? 'cut: {{names}}' : k === 'preprocessUndescribed' ? 'no words: {{names}}' : k === 'preprocessNoLanguage' ? 'no language: {{names}}' : k === 'preprocessWordless' ? 'wordless: {{names}}' : k)} markStep={() => {}} />); });
    calls.length = 0;
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const button = (label: string) => [...container.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label).at(-1) as HTMLButtonElement;
  const click = (label: string) => act(async () => { button(label).click(); });
  const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const caption = () => container.querySelector('input[placeholder="musicDescription"]') as HTMLInputElement;
  const preprocessPath = () => container.querySelector('input[placeholder="./datasets/my_lora_dataset.json"]') as HTMLInputElement;
  const names = () => calls.map(([name]) => name);
  const boxes = () => [...container.querySelectorAll('input[type="checkbox"].w-4')] as HTMLInputElement[]; // the dataset's, the song's

  it('a song without a known tempo keeps none: the LoRA learned 120', async () => {
    const bpm = () => container.querySelector('input[placeholder="auto"][type="number"]') as HTMLInputElement;
    expect(bpm().value).toBe('');
    await type(caption(), 'slow gospel');
    await click('preprocess');
    expect(calls[1]).toMatchObject(['sample', { bpm: null }]);
    await type(bpm(), '92');
    await click('preprocess');
    expect(calls.filter(([name]) => name === 'sample').at(-1)![1]).toMatchObject({ bpm: 92 });
    await type(bpm(), '');
    await click('preprocess');
    expect(calls.filter(([name]) => name === 'sample').at(-1)![1]).toMatchObject({ bpm: null });
  });

  it('offers the languages of the Create tab, and shows one it does not know as it is', async () => {
    const list = () => [...container.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'instrumental')) as HTMLSelectElement;
    const values = [...list().options].map((o) => o.value);
    expect(values.slice(0, 2)).toEqual(['instrumental', 'unknown']);
    expect([...values].sort()).toEqual(['instrumental', ...VOCAL_LANGUAGE_KEYS.map((l) => l.value)].sort());
    const show = async (language: string) => {
      held.sample.language = language;
      await act(async () => { root.render(<DatasetTab key={language} token="tok" t={(k: string) => k} markStep={() => {}} />); });
      held.sample.language = 'instrumental';
      return list().selectedOptions[0].textContent;
    };
    expect(await show('ht')).toBe('vocalHaitianCreole');
    expect(await show('gcf')).toBe('gcf'); // it read "Instrumental"
  });

  it('Preprocess names the songs left out, neither labelled nor edited', async () => {
    leftOut = ['two.wav'];
    await click('preprocess');
    expect(container.textContent).toContain('left out: 1 (two.wav)');
    leftOut = ['1', '2', '3', '4', '5', '6', '7'];
    await click('preprocess');
    expect(container.textContent).toContain('left out: 7 (1, 2, 3, 4, 5, …)');
    leftOut = [];
    await click('preprocess');
    expect(container.textContent).not.toContain('left out');
  });

  it('Preprocess names the songs cut at 4 minutes, those without a description and those without a language', async () => {
    [cut, undescribed, noLanguage, wordless] = [['long.wav'], ['empty.wav'], ['sung.wav'], ['voice.wav']];
    try { await click('preprocess'); } finally { [cut, undescribed, noLanguage, wordless] = [[], [], [], []]; }
    expect(container.textContent).toContain('cut: long.wav');
    expect(container.textContent).toContain('no words: empty.wav');
    expect(container.textContent).toContain('no language: sung.wav');
  });

  it('Preprocess sends the settings and the fields on screen first', async () => {
    await type(caption(), 'slow gospel');
    await click('preprocess');
    expect(names()).toEqual(['settings', 'sample', 'preprocess']);
    expect(calls[1][1]).toMatchObject({ sampleIdx: 0, caption: 'slow gospel' });
    calls.length = 0;
    await click('preprocess'); // nothing new on screen
    expect(names()).toEqual(['settings', 'preprocess']);
  });

  it('Preprocess on another file leaves the dataset shown alone', async () => {
    await type(caption(), 'slow gospel');
    await type(preprocessPath(), '/d/other.json');
    await click('preprocess');
    expect(names()).toEqual(['preprocess']);
    expect(caption().value).toBe('slow gospel');
  });

  it('Save the dataset takes the fields on screen', async () => {
    await type(caption(), 'slow gospel');
    await click('saveDataset');
    expect(names()).toEqual(['settings', 'sample', 'save']);
  });

  it('a save refused leaves Preprocess on the file that exists', async () => {
    const path = [...container.querySelectorAll('input')].filter((i) => i.value === '/d/v2.json')[1];
    await type(path, '/elsewhere/x.json');
    saveStatus = '❌ Failed to save dataset';
    await click('saveDataset');
    saveStatus = 'saved';
    expect(container.textContent).toContain('Failed to save dataset');
    expect(preprocessPath().value).toBe('/d/v2.json');
  });

  it('stops there when the engine refuses the fields', async () => {
    sampleStatus = '❌ No dataset loaded';
    await type(caption(), 'slow gospel');
    await click('preprocess');
    expect(names()).toEqual(['settings', 'sample']);
    expect(container.textContent).toContain('No dataset loaded');
  });

  it('words typed for a song say that it is sung', async () => {
    const words = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(boxes()[1].checked).toBe(true);
    await type(words, 'my words');
    expect(boxes()[1].checked).toBe(false);
    await click('saveSample');
    expect(calls[0][1]).toMatchObject({ lyrics: 'my words', instrumental: false, language: 'unknown' });
    expect(boxes()[0].checked).toBe(true);
  });

  it('the box of the whole dataset changed: the song shown is read again', async () => {
    await click('applySettings');
    expect(names()).toEqual(['settings']);
    await act(async () => { boxes()[0].click(); });
    await click('applySettings');
    expect(names()).toEqual(['settings', 'settings', 'preview']);
    expect(caption().value).toBe('read again');
  });

  it('Load beside Preprocess does not read again the file in hand, and shows another one', async () => {
    await click('load');
    expect(names()).toEqual([]);
    await type(preprocessPath(), '/d/other.json');
    await click('load');
    expect(names()).toEqual(['load']);
    expect(caption().value).toBe('of the other file');
  });

  it('Auto-label sends what is on screen first, and a refusal leaves it there', async () => {
    refused = true;
    await type(caption(), 'slow gospel');
    await act(async () => { boxes()[0].click(); });
    await click('autoLabelAll');
    expect(names()).toEqual(['settings', 'sample', 'label']);
    expect(calls[0][1]).toMatchObject({ allInstrumental: false });
    expect(calls[1][1]).toMatchObject({ caption: 'slow gospel' });
    expect(caption().value).toBe('slow gospel');
    expect(container.textContent).toContain('refused');
  });

  it('loading a dataset asks before it drops what is not saved', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await click('loadDataset'); // everything is saved
    expect([names(), confirm.mock.calls]).toEqual([['load'], []]);
    calls.length = 0;
    await type(caption(), 'slow gospel'); // on screen only
    await click('loadDataset');
    expect([names(), confirm.mock.calls]).toEqual([[], [['datasetUnsavedConfirm']]]);
    await type(caption(), 'of the other file');
    unsaved = true; // in the engine: a label, a song saved apart
    await type(preprocessPath(), '/d/other.json');
    await click('load');
    expect(names()).toEqual([]);
    confirm.mockReturnValue(true);
    await click('load');
    expect(names()).toEqual(['load']);
    vi.unstubAllGlobals();
  });

  it('numbers the songs once, from 1', () => {
    expect([...container.querySelectorAll('th')].map((h) => h.textContent)).toEqual(['#', 'Filename', 'Duration']);
    expect([...container.querySelectorAll('tbody tr')].map((r) => r.firstElementChild?.textContent)).toEqual(['1', '2']);
  });
});
