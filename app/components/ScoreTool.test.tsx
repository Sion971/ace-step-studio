// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import type { Song } from '../types';

type RollProps = { audioUrl: string; stemName: string; openScore?: boolean; song?: { title?: string; bpm?: number }; onClose: () => void };
const roll = vi.hoisted(() => ({ props: null as null | RollProps }));
vi.mock('./MidiPianoRoll', () => ({ MidiPianoRoll: (p: RollProps) => { roll.props = p; return <div>the roll</div>; } }));
const { ScoreTool } = await import('./ScoreTool');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const song = { id: 's1', title: 'Made here', audioUrl: '/audio/s1.flac', bpm: 85, keyScale: 'E major', timeSignature: '4', lyrics: '', style: '', coverUrl: '', duration: '3:00', createdAt: new Date(), tags: [] } as Song;
const track = { id: 't1', filename: 'demo.wav', audio_url: '/audio/t1.wav' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('the sheet music tool', () => {
  let container: HTMLDivElement;
  let root: Root;
  let calls: { url: string; body: unknown }[];
  let answers: Record<string, () => Response>;
  const onImported = vi.fn();
  const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0)); });
  const text = () => container.textContent ?? '';
  const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(label))!;
  const click = async (label: string) => { await act(async () => { button(label).click(); }); await settle(); };
  const count = (url: string) => calls.filter(c => c.url === url).length;
  const separated = () => calls.find(c => c.url === '/api/demucs/separate')!.body as FormData;

  beforeEach(async () => {
    localStorage.setItem('language', 'en');
    calls = []; roll.props = null; onImported.mockReset();
    answers = {
      '/api/demucs/separate': () => json({ success: true, stems: calls.at(-1)!.body instanceof FormData && (calls.at(-1)!.body as FormData).get('stems') === 'voice' ? { vocals: '/stems/vocals.wav' } : { vocals: '/four/vocals.wav', bass: '/stems/bass.wav' } }),
      '/api/audio-analysis': () => json({ analysis: { available: true, bpm: 92, keyScale: 'G major', timeSignature: '3/4' }, saved: true }),
      '/api/reference-tracks': () => json({ track: { id: 't9', filename: 'new one.mp3', audio_url: '/audio/t9.mp3' } }),
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, body: init?.body }); return answers[url]?.() ?? new Response(new Blob(['x'])); }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><ScoreTool token="tok" songs={[song]} tracks={[track]} onImported={onImported} /></I18nProvider>); });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

  it('one click separates the song, takes the vocals and opens their score', async () => {
    expect(button(en.scoreToolStart).disabled).toBe(true); // nothing chosen yet
    await click('Made here');
    await click(en.scoreToolStart);
    expect(separated().get('stems')).toBe('voice');
    expect(roll.props).toMatchObject({ audioUrl: '/stems/vocals.wav', stemName: en.trackVocals, openScore: true, song: { title: 'Made here', bpm: 85 } });
    expect(count('/api/audio-analysis')).toBe(0); // its tempo is known
  });

  it('the bass has its own separation, and each is done once', async () => {
    await click('Made here');
    await click(en.scoreToolStart);
    act(() => { roll.props!.onClose(); });
    await click(en.trackBass);
    await click(en.scoreToolStart);
    expect(roll.props).toMatchObject({ audioUrl: '/stems/bass.wav', stemName: en.trackBass });
    expect(count('/api/demucs/separate')).toBe(2);
    act(() => { roll.props!.onClose(); });
    await click(en.trackVocals);
    await click(en.scoreToolStart);
    expect(roll.props).toMatchObject({ audioUrl: '/stems/vocals.wav' });
    expect(count('/api/demucs/separate')).toBe(2);
  });

  it('a lone voice or instrument goes without separation', async () => {
    await click('Made here');
    await click(en.scoreToolWhole);
    await click(en.scoreToolStart);
    expect(count('/api/demucs/separate')).toBe(0);
    expect(roll.props).toMatchObject({ audioUrl: '/audio/s1.flac' });
  });

  it('the tempo of an import is measured first', async () => {
    await click('demo');
    await click(en.scoreToolStart);
    expect(roll.props!.song).toMatchObject({ title: 'demo', bpm: 92, keyScale: 'G major', timeSignature: '3' });
    expect(onImported).toHaveBeenCalled(); // the analysis was kept with it
  });

  it('without a measure (the card is busy) the score still comes', async () => {
    answers['/api/audio-analysis'] = () => json({ error: 'busy' }, 409);
    await click('demo');
    await click(en.scoreToolStart);
    expect(roll.props).toMatchObject({ audioUrl: '/stems/vocals.wav' });
    expect(roll.props!.song!.bpm).toBeUndefined();
  });

  it('an audio file is imported and chosen', async () => {
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'new one.mp3', { type: 'audio/mpeg' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(onImported).toHaveBeenCalled();
    expect(button('new one').getAttribute('aria-pressed')).toBe('true');
    expect(button(en.scoreToolStart).disabled).toBe(false);
  });

  it('a failed separation says why, and can be tried again', async () => {
    answers['/api/demucs/separate'] = () => json({ error: 'no room on the card' }, 500);
    await click('Made here');
    await click(en.scoreToolStart);
    expect(text()).toContain('no room on the card');
    expect(roll.props).toBeNull();
    expect(button(en.scoreToolStart).disabled).toBe(false);
  });

  it('finds a title by its letters, accents aside', async () => {
    const search = container.querySelector<HTMLInputElement>('input[type=search]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'DÉMO');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(text()).toContain('demo');
    expect(text()).not.toContain('Made here');
  });
});
