// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const createSample = vi.fn();
vi.mock('../services/api', () => ({ generateApi: { createSample: (...args: unknown[]) => createSample(...args) } }));
const orGenerate = vi.fn();
vi.mock('../services/llm/openrouter', () => ({
  OpenRouterProvider: class { generate(...args: unknown[]) { return orGenerate(...args); } },
}));

import { useGenerateClick, type GenerateClick, type GenerateClickOptions } from './useGenerateClick';
import type { JobSlot } from './generationPayload';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function setup(over: Partial<GenerateClickOptions> = {}) {
  let n = 0;
  const calls: string[] = [];
  const options: GenerateClickOptions = {
    blocked: false, preflightWillRun: false, localPreflightWillRun: false, payloadValidWithoutDraft: true,
    token: 'tok', bulkCount: 1, setBulkCount: vi.fn(), randomSeed: false, seed: 42, title: 'Song', style: 'piano',
    lyrics: '', songDescription: '', selectedModel: 'turbo', vocalLanguage: 'fr', instrumental: false, duration: -1, bpm: 0, keyScale: '', timeSignature: '',
    thinking: false, lmTemperature: 0.8, lmTopK: 0, lmTopP: 0.9,
    setLastOpenRouterModelId: vi.fn(),
    prepareRequest: vi.fn((draft) => (job: JobSlot) => ({ title: `${draft?.caption ?? 'typed'}#${job.index}`, seed: job.seed, _tempId: job.tempId }) as never),
    onGenerate: vi.fn(async (p: { title?: string }) => { calls.push(`sent ${p.title}`); }),
    incrementPendingClicks: vi.fn((k) => calls.push(`+${k}`)),
    decrementPendingClicks: vi.fn((k) => calls.push(`-${k}`)),
    createTempSongForClick: vi.fn((preview: string) => { calls.push(`card ${preview}`); return `tmp${++n}`; }),
    removeTempSongForClick: vi.fn((id: string) => calls.push(`remove ${id}`)),
    updateTempSongForClick: vi.fn(),
    registerPreflightAbort: vi.fn(), unregisterPreflightAbort: vi.fn(),
    waitForJobsToDrain: vi.fn(async () => {}),
    ...over,
  };
  let state: GenerateClick | null = null;
  function Probe() { state = useGenerateClick(options); return null; }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  return {
    options, calls,
    click: () => act(async () => { await state!.handleGenerate(); }),
    /** The pre-flight flags after the last render. */
    flags: () => ({ preflightFailed: state!.preflightFailed, localPreflightFailed: state!.localPreflightFailed }),
    unmount: () => act(() => root.unmount()),
  };
}

describe('useGenerateClick', () => {
  afterEach(() => { createSample.mockReset(); orGenerate.mockReset(); });

  it('does nothing while a reason not to start is shown', async () => {
    const h = setup({ blocked: true });
    await h.click();
    expect(h.calls).toEqual([]);
    h.unmount();
  });

  it('shows the counter and one card per job at once, then sends the jobs in order with their own seeds', async () => {
    const h = setup({ bulkCount: 3 });
    await h.click();
    expect(h.calls).toEqual(['+3', 'card Song (1)', 'card Song (2)', 'card Song (3)', 'sent typed#0', 'sent typed#1', 'sent typed#2']);
    const sent = (h.options.onGenerate as ReturnType<typeof vi.fn>).mock.calls.map(([p]) => p);
    expect(sent.map((p) => p._tempId)).toEqual(['tmp1', 'tmp2', 'tmp3']);
    expect(sent[0].seed).toBe(42);
    expect(sent[1].seed).not.toBe(42);
    expect(h.options.setBulkCount).toHaveBeenCalledWith(1);
    h.unmount();
  });

  it('a job the server refuses gives back its own slot and card only', async () => {
    const onGenerate = vi.fn(async (p: { title?: string }) => { if (p.title === 'typed#1') throw new Error('500'); });
    const h = setup({ bulkCount: 3, onGenerate });
    await h.click();
    expect(h.calls.filter((c) => c.startsWith('-') || c.startsWith('remove'))).toEqual(['-1', 'remove tmp2']);
    expect(onGenerate).toHaveBeenCalledTimes(3);
    h.unmount();
  });

  it('local pre-flight: waits for the running jobs, then builds the request from the draft', async () => {
    createSample.mockResolvedValue({ caption: 'lm caption', lyrics: '[Verse]\nla la', bpm: 90 });
    const order: string[] = [];
    const h = setup({
      localPreflightWillRun: true, style: '', songDescription: 'a calm gospel song',
      waitForJobsToDrain: vi.fn(async () => { order.push('drained'); }),
    });
    createSample.mockImplementation(async () => { order.push('lm'); return { caption: 'lm caption', lyrics: '[Verse]\nla la', bpm: 90 }; });
    await h.click();
    expect(order).toEqual(['drained', 'lm']);
    expect(h.calls).toContain('sent lm caption#0');
    h.unmount();
  });

  it('the lyrics are written for the settings chosen, by either writer; a tempo in the description counts too', async () => {
    createSample.mockResolvedValue({ caption: 'c', lyrics: 'l' });
    orGenerate.mockResolvedValue({ caption: 'c', lyrics: 'l' });
    const chosen = { songDescription: 'rain, 90-94 BPM', duration: 120, keyScale: 'A minor', timeSignature: '3' };
    for (const over of [{ localPreflightWillRun: true }, { preflightWillRun: true }]) {
      const h = setup({ ...chosen, ...over });
      await h.click();
      h.unmount();
    }
    expect(createSample.mock.calls[0][0]).toMatchObject({ bpm: 92, duration: 120, keyScale: 'A minor', timeSignature: '3' });
    expect(orGenerate.mock.calls[0][0]).toMatchObject({ bpm: 92, durationSec: 120, keyScale: 'A minor', timeSignature: '3' });
    const h = setup({ ...chosen, bpm: 70, localPreflightWillRun: true });
    await h.click();
    expect(createSample.mock.calls[1][0].bpm).toBe(70);
    h.unmount();
  });

  it('local pre-flight that fails with nothing typed: no request, every slot and card given back', async () => {
    createSample.mockRejectedValue(new Error('LM down'));
    const h = setup({ localPreflightWillRun: true, payloadValidWithoutDraft: false, bulkCount: 2, style: '' });
    await h.click();
    expect(h.options.onGenerate).not.toHaveBeenCalled();
    expect(h.calls).toEqual(expect.arrayContaining(['-2', 'remove tmp1', 'remove tmp2']));
    expect(h.flags()).toEqual({ preflightFailed: null, localPreflightFailed: 'nothing' });
    h.unmount();
  });

  it('local pre-flight that fails with a style typed: generates without the draft and says so', async () => {
    createSample.mockRejectedValue(new Error('LM down'));
    const h = setup({ localPreflightWillRun: true, payloadValidWithoutDraft: true });
    await h.click();
    expect(h.calls).toContain('sent typed#0');
    expect(h.flags().localPreflightFailed).toBe('sent');
    // The next click starts by clearing what the last one said.
    createSample.mockResolvedValue({ caption: 'lm', lyrics: 'la la' });
    await h.click();
    expect(h.flags().localPreflightFailed).toBeNull();
    h.unmount();
  });

  it('OpenRouter pre-flight that fails with a style typed: generates without the lyrics and says so', async () => {
    orGenerate.mockRejectedValue(new Error('401'));
    const h = setup({ preflightWillRun: true, payloadValidWithoutDraft: true, songDescription: 'a song about rain' });
    await h.click();
    expect(h.calls).toContain('sent typed#0');
    expect(h.flags()).toEqual({ preflightFailed: 'sent', localPreflightFailed: null });
    h.unmount();
  });

  it('OpenRouter pre-flight that fails with nothing typed: nothing is sent, and it is said', async () => {
    orGenerate.mockRejectedValue(new Error('401'));
    const h = setup({ preflightWillRun: true, payloadValidWithoutDraft: false, style: '', songDescription: 'a song about rain' });
    await h.click();
    expect(h.options.onGenerate).not.toHaveBeenCalled();
    expect(h.flags()).toEqual({ preflightFailed: 'nothing', localPreflightFailed: null });
    h.unmount();
  });
});
