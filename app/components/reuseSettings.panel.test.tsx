// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import type { Song } from '../types';
import { en } from '../i18n/en';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));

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

  it('sends them again on the next generation, the output preferences of the session excepted', async () => {
    const song = {
      id: 's1', userId: 'u1', title: 'Pas sur la route', audioUrl: '/audio/s1.mp3', style: 'piano, voix douce',
      lyrics: '[Verse 1]\nPas sur la route', generationParams: PARAMS, coverUrl: '', duration: '2:30',
      createdAt: new Date(), tags: [],
    } as unknown as Song;
    const onGenerate = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider>
          <CreatePanel onGenerate={onGenerate} isGenerating={false} initialData={{ song, timestamp: 1 }} />
        </I18nProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.startsWith(en.createButton))!;
    expect(button.disabled, button.title).toBe(false);
    await act(async () => { button.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(onGenerate).toHaveBeenCalledTimes(1);
    const sent = onGenerate.mock.calls[0][0];
    expect(sent).toMatchObject({
      ditModel: PARAMS.ditModel, bpm: 92, keyScale: 'A minor', inferenceSteps: 30, guidanceScale: 6, shift: 1.5,
      samplerMode: 'heun', schedulerType: 'cosine', dcwEnabled: false, dcwMode: 'low', dcwScaler: 0.07,
      dcwHighScaler: 0.03, dcwWavelet: 'db4', retakeSeed: 77, retakeVariance: 0.3,
      flowEditNMin: 0.2, flowEditNMax: 0.8, flowEditNAvg: 2, lmNegativePrompt: 'no drums',
    });
    // MP3 quality is the session's, not the song's.
    expect(sent.mp3Bitrate).toBe('128k');
  });
});
