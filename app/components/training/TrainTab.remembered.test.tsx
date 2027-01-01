// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ExportTab } from './ExportTab';
import { TrainTab } from './TrainTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Paused, a song made meanwhile, then "Resume": the tab had its default settings again, and the run went on with them.
let container: HTMLDivElement;
let root: Root;
let status: Record<string, unknown>;
let sent: Record<string, unknown>[];
const open = async (element = <TrainTab token="tok" t={(k: string) => k} markStep={() => {}} />) => {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => { root.render(element); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
};
const leave = () => { act(() => root.unmount()); container.remove(); };
const type = (input: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const choose = (option: string) => act(() => {
  const select = [...container.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === option))!;
  select.value = option;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
const field = (value: string) => [...container.querySelectorAll('input')].find((i) => i.value === value) as HTMLInputElement;
const start = async () => {
  await act(async () => { [...container.querySelectorAll('button')].find((b) => /startTraining|resumeTraining/.test(b.textContent ?? ''))!.click(); });
  return sent.at(-1)!;
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sent = [];
  status = { state: 'idle', message: '', epoch: 0, totalEpochs: 0, metrics: [], log: '', lastCheckpoint: null };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('/api/training/start')) sent.push(JSON.parse(String(init!.body)));
    return { ok: true, json: async () => (String(url).includes('/api/training/status') ? status
      : String(url).includes('/api/pipeline/status') ? { state: 'ready', download: { profile: { vramGiB: 7.6, mode: 'gpu' } } } : {}) };
  }));
});
afterEach(() => { leave(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('keeps the settings when the tab is left, and resumes with them', async () => {
  await open();
  await choose('linear');
  await choose('lokr');
  type(field('./lora_output'), './mine');
  type(field('0.0001'), '0.0003');
  const first = await start();
  expect(first).toMatchObject({ schedulerType: 'linear', adapterType: 'lokr', outputDir: './mine', learningRate: 0.0003, resumeCheckpoint: null });
  leave();

  status = { ...status, state: 'paused', resumeFrom: 'mine/checkpoints/epoch_4' };
  await open();
  expect(await start()).toEqual({ ...first, resumeCheckpoint: 'mine/checkpoints/epoch_4' });
});

it.each(['idle', 'error', 'stopped'])('proposes to resume what was left unfinished (%s), and starts from nothing once the field is emptied', async (state) => {
  status = { ...status, state, resumeFrom: 'out/epoch_4' };
  await open();
  expect(container.textContent).toContain('resumeTraining');
  expect(container.textContent).toContain('trainingResumeHint');
  type(field('out/epoch_4'), '');
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); // it does not come back by itself
  expect(container.textContent).toContain('startTraining');
  expect(container.textContent).not.toContain('trainingResumeHint');
  expect(await start()).toMatchObject({ resumeCheckpoint: null });
});

it('a training that ended leaves nothing to resume in the field', async () => {
  status = { ...status, state: 'paused', resumeFrom: 'out/epoch_4' };
  await open();
  for (const state of ['running', 'completed']) {
    status = { ...status, state, resumeFrom: null };
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
  }
  expect(field('out/epoch_4')).toBeUndefined();
  expect(container.textContent).toContain('startTraining');
});

it('does not keep the checkpoint resumed: the next LoRA would start from the former one', async () => {
  await open();
  type(container.querySelector('input[placeholder="optional"]') as HTMLInputElement, './old/epoch_9');
  choose('linear');
  leave();
  await open();
  expect(await start()).toMatchObject({ schedulerType: 'linear', resumeCheckpoint: null });
});

it('keeps the settings of a run started as the tab proposed them, also when the preset of the card changes', async () => {
  await open();
  const first = await start();
  expect(first).toMatchObject({ gradientAccumulation: 8, streamBlocks: true }); // the preset of 8 GB
  leave();
  await open();
  expect(await start()).toEqual(first);
});

it('gives the rate back after Prodigy, also once the tab was left', async () => {
  await open();
  type(field('0.0001'), '0.0003');
  choose('prodigy');
  leave();
  await open();
  expect(field('1')).toBeDefined();
  choose('adamw');
  expect((await start()).learningRate).toBe(0.0003);
});

it('takes nothing of settings that cannot be read', async () => {
  localStorage.setItem('ace-training-settings', JSON.stringify({ params: { rank: 'x', epochs: null, learningRate: 0.0002, other: 1 }, presetId: 5 }));
  await open();
  const body = await start();
  expect(body).toMatchObject({ rank: 16, epochs: 100, learningRate: 0.0002 });
  expect(body).not.toHaveProperty('other');
  leave();
  localStorage.setItem('ace-training-settings', '{');
  await open();
});

it('"Export" proposes the folder of the training', async () => {
  const tab = <ExportTab token="tok" t={(k: string) => k} markStep={() => {}} />;
  await open(tab);
  expect(field('./lora_output')).toBeDefined();
  leave();
  await open();
  type(field('./lora_output'), './mine');
  leave();
  await open(tab);
  expect(field('./mine')).toBeDefined();
});
