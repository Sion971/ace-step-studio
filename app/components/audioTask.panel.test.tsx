// @vitest-environment happy-dom
// The task the audio slot sets (taskType), the repaint region and the audio codes, as the request sends them. Written
// before moving these states from CreatePanel into useAudioSource: the panel must behave the same before and after.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));

import { CreatePanel } from './CreatePanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('ace-style', 'piano ballad');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const render = async (props: Partial<React.ComponentProps<typeof CreatePanel>> = {}) => {
  const onGenerate = vi.fn();
  await act(async () => {
    root.render(<I18nProvider><CreatePanel onGenerate={onGenerate} isGenerating={false} {...props} /></I18nProvider>);
  });
  await flush();
  return onGenerate;
};
const generate = async (onGenerate: ReturnType<typeof vi.fn>) => {
  const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.startsWith(en.createButton))!;
  expect(button.disabled, button.title).toBe(false);
  await act(async () => { button.click(); });
  await flush();
  return onGenerate.mock.calls[onGenerate.mock.calls.length - 1][0];
};
/** Loads a parameters file through the input of the Advanced settings. */
const loadParamsFile = async (data: Record<string, unknown>) => {
  const header = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes(en.advancedSettings))!;
  await act(async () => { header.click(); });
  const input = container.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement;
  const file = new File([JSON.stringify(data)], 'params.json', { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  for (let i = 0; i < 5; i++) await flush(); // FileReader
};

describe('the task, the region and the audio codes reach the request', () => {
  it('an audio chosen for a Cover sets the cover task', async () => {
    const onGenerate = await render({ pendingAudioSelection: { target: 'source', url: '/audio/s1.mp3', title: 'Old', mode: 'cover' } });
    expect(await generate(onGenerate)).toMatchObject({ taskType: 'cover', sourceAudioUrl: '/audio/s1.mp3' });
  });

  it('Extract with a description left over: no song is written, the track stays what is asked for', async () => {
    localStorage.setItem('ace-style', '');
    localStorage.setItem('ace-songDescription', 'chant joyeux r&b');
    vi.stubGlobal('fetch', vi.fn(async (input: string) => new Response(JSON.stringify(
      String(input).includes('model-status') ? { state: 'ready', connected: true, activeModel: 'acestep-v15-base', activeLmModel: 'acestep-5Hz-lm-1.7B' }
        : String(input).includes('create-sample') ? { caption: 'smooth R&B', lyrics: 'la la' } : {}), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const onGenerate = await render({ pendingAudioSelection: { target: 'source', url: '/audio/s1.mp3', title: 'Old', mode: 'extract' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      await loadParamsFile({ track_name: 'drums' });
      const picker = container.querySelector<HTMLSelectElement>('[data-testid="track-picker"] select')!;
      await act(async () => { picker.value = 'drums'; picker.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(container.textContent).toContain(en.hintDescriptionNoTrack);
      expect(await generate(onGenerate)).toMatchObject({ taskType: 'extract', trackName: 'drums', style: '', lyrics: '' });
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('create-sample'))).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('a parameters file gives the task, the repaint region and the audio codes', async () => {
    const onGenerate = await render({ pendingAudioSelection: { target: 'source', url: '/audio/s1.mp3', title: 'Old', mode: 'cover' } });
    await loadParamsFile({ task_type: 'repaint', repainting_start: 12, repainting_end: 40, audio_codes: '<|audio_code_1|>' });
    expect(await generate(onGenerate)).toMatchObject({
      taskType: 'repaint', repaintingStart: 12, repaintingEnd: 40, audioCodes: '<|audio_code_1|>',
    });
  });

  it('without audio the task is text to music, with no region and no codes', async () => {
    const onGenerate = await render();
    const sent = await generate(onGenerate);
    expect(sent.taskType).toBe('text2music');
    expect(sent.repaintingStart).toBeUndefined();
    expect(sent.audioCodes).toBeUndefined();
  });
});
