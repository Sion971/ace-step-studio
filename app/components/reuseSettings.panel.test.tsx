// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import type { Song } from '../types';
import { en } from '../i18n/en';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));

// A song reused waits for the saved settings: none here, read at once (savedSettings.panel.test.tsx has some).
vi.mock('../services/savedSettings', () => ({ loadSettings: async () => ({}), saveSettings: async () => {} }));

import { CreatePanel } from './CreatePanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// What a song made on a merge (not a Turbo) with the advanced settings changed stores in generation_params.
const PARAMS = {
  ditModel: 'acestep-v15-xl-merge-base-turbo30',
  vocalLanguage: 'fr', bpm: 92, keyScale: 'A minor', timeSignature: '4', duration: 150,
  inferenceSteps: 30, guidanceScale: 6, shift: 1.5, useAdg: false,
  samplerMode: 'heun', schedulerType: 'cosine',
  dcwEnabled: false, dcwMode: 'low', dcwScaler: 0.07, dcwHighScaler: 0.03, dcwWavelet: 'db4',
  retakeSeed: 77, retakeVariance: 0.3,
  flowEditNMin: 0.2, flowEditNMax: 0.8, flowEditNAvg: 2,
  lmNegativePrompt: 'no drums', mp3Bitrate: '320k',
};

describe('Reuse restores the settings a song was made with', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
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

  const render = async (params: Record<string, unknown>, onGenerate = vi.fn()) => {
    const song = {
      id: 's1', userId: 'u1', title: 'Pas sur la route', audioUrl: '/audio/s1.mp3', style: 'piano, voix douce',
      lyrics: '[Verse 1]\nPas sur la route', generationParams: params, coverUrl: '', duration: '2:30',
      createdAt: new Date(), tags: [],
    } as unknown as Song;
    await act(async () => {
      root.render(
        <I18nProvider>
          <CreatePanel onGenerate={onGenerate} isGenerating={false} initialData={{ song, timestamp: 1 }} />
        </I18nProvider>,
      );
    });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    return onGenerate;
  };
  const buttons = () => Array.from(container.querySelectorAll('button'));
  const generate = async (onGenerate: ReturnType<typeof vi.fn>) => {
    const button = buttons().find(b => b.textContent?.startsWith(en.createButton))!;
    expect(button.disabled, button.title).toBe(false);
    await act(async () => { button.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(onGenerate).toHaveBeenCalledTimes(1);
    return onGenerate.mock.calls[0][0];
  };
  // The panel starts on the XL Turbo (no model saved in this browser).
  const LOADED = 'acestep-v15-xl-turbo-bf16';

  it('with the loaded model: sends every setting of the song again, the session\'s MP3 quality excepted', async () => {
    const onGenerate = await render({ ...PARAMS, ditModel: LOADED });
    expect(container.querySelector('[data-testid="reuse-model-choice"]')).toBeNull();
    const sent = await generate(onGenerate);
    expect(sent).toMatchObject({
      ditModel: LOADED, bpm: 92, keyScale: 'A minor', inferenceSteps: 30, guidanceScale: 6, shift: 1.5,
      samplerMode: 'heun', schedulerType: 'cosine', dcwMode: 'low', dcwScaler: 0.07,
      dcwHighScaler: 0.03, dcwWavelet: 'db4', retakeSeed: 77, retakeVariance: 0.3,
      flowEditNMin: 0.2, flowEditNMax: 0.8, flowEditNAvg: 2, lmNegativePrompt: 'no drums',
    });
    expect(sent.mp3Bitrate).toBe('128k');
  });

  it('with another model: asks first, and "Keep" leaves the loaded model and its settings', async () => {
    const onGenerate = await render(PARAMS);
    const choice = container.querySelector('[data-testid="reuse-model-choice"]');
    expect(choice?.textContent).toContain('Merge');
    await act(async () => { buttons().find(b => b.textContent?.startsWith('Keep '))!.click(); });
    expect(container.querySelector('[data-testid="reuse-model-choice"]')).toBeNull();
    const sent = await generate(onGenerate);
    // The song's other settings came back; the Turbo's own stayed (8 steps, shift 3, Euler).
    expect(sent).toMatchObject({ ditModel: LOADED, bpm: 92, dcwMode: 'low', retakeVariance: 0.3, lmNegativePrompt: 'no drums',
      inferenceSteps: 8, shift: 3, samplerMode: 'euler' });
  });

  it('with another model: "Load" loads it the menu\'s way and keeps the song\'s settings over its defaults', async () => {
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const onGenerate = await render(PARAMS);
    await act(async () => { buttons().find(b => b.textContent?.startsWith('Load '))!.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    const switchCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/generate/switch-model'));
    expect(switchCall, 'the engine is asked to load the song\'s model').toBeDefined();
    expect(JSON.parse(String((switchCall![1] as RequestInit).body)).model).toBe(PARAMS.ditModel);
    const sent = await generate(onGenerate);
    expect(sent).toMatchObject({
      ditModel: PARAMS.ditModel, inferenceSteps: 30, guidanceScale: 6, shift: 1.5, useAdg: false,
      samplerMode: 'heun', schedulerType: 'cosine', dcwEnabled: false, bpm: 92,
    });
  });
});
