// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const createSample = vi.fn();
const formatInput = vi.fn();
vi.mock('../services/api', () => ({
  generateApi: { createSample: (...a: unknown[]) => createSample(...a), formatInput: (...a: unknown[]) => formatInput(...a) },
}));

import { useAiAssist, type AiAssistOptions } from './useAiAssist';
import { DEFAULT_GENERATION_SETTINGS } from '../utils/generationSettings';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function setup(over: Partial<AiAssistOptions> = {}) {
  const options: AiAssistOptions = {
    useOpenRouter: false, languageToWrite: 'fr', token: 'tok', style: 'calm gospel, Rhodes', lyrics: '[Verse]\nmy words',
    settings: DEFAULT_GENERATION_SETTINGS,
    setStyle: vi.fn(), setLyrics: vi.fn(), setBpm: vi.fn(), setDuration: vi.fn(), setKeyScale: vi.fn(),
    setTimeSignature: vi.fn(), setLastOpenRouterModelId: vi.fn(), t: (key: string) => key,
    ...over,
  };
  let api!: ReturnType<typeof useAiAssist>;
  function Probe() { api = useAiAssist(options); return null; }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  return { options, api: () => api, unmount: () => act(() => root.unmount()) };
}

describe('useAiAssist (local language model)', () => {
  afterEach(() => { createSample.mockReset(); formatInput.mockReset(); });

  it('Generate lyrics: writes them, and fills BPM, length, key and time signature only where they are on auto', async () => {
    createSample.mockResolvedValue({ lyrics: '[Verse]\nnew words', caption: 'x', bpm: 96, duration: 150, keyScale: 'A minor', timeSignature: '4' });
    const h = setup({ settings: { ...DEFAULT_GENERATION_SETTINGS, bpm: 84 } });
    await act(async () => { await h.api().handleAiGenerate('lyrics'); });
    expect(h.options.setLyrics).toHaveBeenCalledWith('[Verse]\nnew words');
    expect(h.options.setStyle).not.toHaveBeenCalled();
    expect(h.options.setBpm).not.toHaveBeenCalled(); // 84 was chosen by the user
    expect(h.options.setDuration).toHaveBeenCalledWith(150);
    expect(h.options.setKeyScale).toHaveBeenCalledWith('A minor');
    expect(h.options.setTimeSignature).toHaveBeenCalledWith('4'); // the value of the menu, not "4/4"
    expect(createSample.mock.calls[0][0]).toMatchObject({ query: 'calm gospel, Rhodes', instrumental: false, bpm: 84 }); // and the lyrics are made for it
    expect(createSample.mock.calls[0][0].duration).toBeUndefined();
    h.unmount();
  });

  it.each([['generate', 'aiWriteFailed'], ['format', 'formatFailedInit']] as const)('says so when it fails (%s), with the reason', async (what, text) => {
    const said = vi.fn();
    vi.stubGlobal('alert', said);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    createSample.mockRejectedValue(new Error('no language model'));
    formatInput.mockRejectedValue(new Error('no language model'));
    const h = setup();
    await act(async () => { await (what === 'generate' ? h.api().handleAiGenerate('style') : h.api().handleFormat('lyrics')); });
    expect(said.mock.calls).toEqual([[`${text}\n\nno language model`]]);
    expect(h.api().isGenStyleActive || h.api().isFmtLyricsActive).toBe(false);
    h.unmount();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Generate needs text in the style field to start from', async () => {
    const h = setup({ style: '  ' });
    await act(async () => { await h.api().handleAiGenerate('style'); });
    expect(createSample).not.toHaveBeenCalled();
    h.unmount();
  });

  it('shows its own loader while it runs, and only that one', async () => {
    let resolve!: (v: unknown) => void;
    createSample.mockReturnValue(new Promise((r) => { resolve = r; }));
    const h = setup();
    let run!: Promise<void>;
    act(() => { run = h.api().handleAiGenerate('style'); });
    expect([h.api().isGenStyleActive, h.api().isGenLyricsActive, h.api().isFmtStyleActive]).toEqual([true, false, false]);
    await act(async () => { resolve({ caption: 'new style' }); await run; });
    expect(h.api().isGenStyleActive).toBe(false);
    expect(h.options.setStyle).toHaveBeenCalledWith('new style');
    h.unmount();
  });

  it.each(['style', 'lyrics'] as const)('Format %s: keeps the time signature as the menu writes it, and sends the settings chosen', async (target) => {
    formatInput.mockResolvedValue({ caption: 'c', lyrics: 'l', time_signature: '6' });
    const h = setup({ settings: { ...DEFAULT_GENERATION_SETTINGS, bpm: 84, vocalLanguage: 'fr' } });
    await act(async () => { await h.api().handleFormat(target); });
    expect(vi.mocked(h.options.setTimeSignature).mock.calls).toEqual([['6']]); // was "6/4"
    expect(formatInput.mock.calls[0][0]).toMatchObject({ bpm: 84, vocalLanguage: 'fr' });
    h.unmount();
  });

  it('a time signature the menu does not have leaves it on auto, and no language chosen sends none', async () => {
    formatInput.mockResolvedValue({ caption: 'c', time_signature: '5/4' });
    const h = setup({ settings: { ...DEFAULT_GENERATION_SETTINGS, vocalLanguage: '' } });
    await act(async () => { await h.api().handleFormat('style'); });
    expect(h.options.setTimeSignature).not.toHaveBeenCalled();
    expect(formatInput.mock.calls[0][0].vocalLanguage).toBeUndefined(); // was "en"
    h.unmount();
  });

  it('Format style: rewrites the caption', async () => {
    formatInput.mockResolvedValue({ caption: 'formatted caption', lyrics: '' });
    const h = setup();
    await act(async () => { await h.api().handleFormat('style'); });
    expect(h.options.setStyle).toHaveBeenCalledWith('formatted caption');
    expect(formatInput.mock.calls[0][0]).toMatchObject({ caption: 'calm gospel, Rhodes' });
    h.unmount();
  });
});
