// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));
vi.mock('./AudioWaveform', () => ({ AudioWaveform: () => null }));
const { StemSeparationModal } = await import('./StemSeparationModal');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('the voice and the instrumental', () => {
  let container: HTMLDivElement;
  let root: Root;
  let calls: { url: string; init?: RequestInit }[];
  let words: () => Response;
  const text = () => container.textContent ?? '';
  const click = async (label: string) => {
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent?.includes(label))!.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 5)); });
  };
  const form = () => calls.find(c => c.url === '/api/demucs/separate')!.init!.body as FormData;

  beforeEach(async () => {
    localStorage.setItem('language', 'en');
    calls = [];
    words = () => json({ words: [{ text: 'Je', time: 5.1 }], heard: [5, 6] });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url === '/api/sung-words') return words();
      if (url === '/api/demucs/separate') return json({ success: true, elapsedSeconds: 5, stems: { vocals: '/v.wav', instrumental: '/i.wav' }, wordless: [[162.6, 164.7]] });
      return new Response(new Blob(['x']));
    }));
    container = document.createElement('div');
    root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><StemSeparationModal audioUrl="/audio/s.flac" song={{ title: 'Song', lyrics: 'Je chante' }} onClose={() => {}} /></I18nProvider>); });
  });
  afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

  it('sends the moments the words are sung, and says what went back to the instrumental', async () => {
    await click(en.stems2);
    await click(en.stemsSeparate);
    expect(JSON.parse(String(calls.find(c => c.url === '/api/sung-words')!.init!.body))).toEqual({ audioUrl: '/audio/s.flac', lyrics: 'Je chante' });
    expect(form().get('stems')).toBe('2');
    expect(JSON.parse(String(form().get('words')))).toEqual([5, 5.1, 6]);
    expect(text()).toContain(en.stemInstrumental);
    expect(text()).toContain('2:42 – 2:44');
  });

  it('separates all the same without words, and says it', async () => {
    words = () => json({ code: 'TOO_FEW_WORDS' }, 422);
    await click(en.stems2);
    await click(en.stemsSeparate);
    expect(form().get('words')).toBeNull();
    expect(text()).toContain(en.stemsNoWords);
  });

  it('keeps everything sung without words in the voice when asked', async () => {
    await click(en.stems2);
    await act(async () => { container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click(); });
    await click(en.stemsSeparate);
    expect(calls.some(c => c.url === '/api/sung-words')).toBe(false);
    expect(form().get('stems')).toBe('2');
    expect(text()).not.toContain(en.stemsNoWords);
  });

  it('asks for no words with 4 stems', async () => {
    await click(en.stemsSeparate);
    expect(calls.some(c => c.url === '/api/sung-words')).toBe(false);
    expect(form().get('stems')).toBe('4');
  });
});
