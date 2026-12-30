// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, useI18n } from '../context/I18nContext';
import { loadLanguage } from '../i18n/translations';
import { MidiPianoRoll } from './MidiPianoRoll';

vi.mock('tone', () => ({ Transport: { stop: () => {}, cancel: () => {}, seconds: 0 }, start: async () => {}, PolySynth: class {}, Synth: class {}, Part: class {} }));
vi.mock('@tonejs/midi', () => ({ Midi: class {} }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => { vi.unstubAllGlobals(); });

describe('a conversion that fails after a language change', () => {
  // Break: read t straight in the conversion effect (it keeps the language of the first render).
  it('says so in the language chosen since', async () => {
    localStorage.setItem('language', 'en');
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/midi/convert'
      ? new Promise<Response>(r => { answer = r; }) // the conversion takes a while
      : new Response(new Blob(['x']))));
    let choose: (l: 'fr') => void = () => {};
    const Probe = () => { choose = useI18n().setLanguage; return null; };
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><Probe /><MidiPianoRoll audioUrl="/a.mp3" stemName="bass" onClose={() => {}} /></I18nProvider>); });
    await act(async () => { choose('fr'); await loadLanguage('fr'); });
    await act(async () => { answer(new Response('{}', { status: 500 })); });
    expect(container.textContent).toContain('Échec de la conversion (500).');
    act(() => root.unmount());
  });
});

describe('an audio that cannot be read', () => {
  const opened = async (fetched: (url: string) => Promise<Response>) => {
    localStorage.setItem('language', 'en');
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { calls.push(url); return fetched(url); }));
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><MidiPianoRoll audioUrl="/api/demucs/stems/x/vocals.wav" stemName="vocals" onClose={() => {}} /></I18nProvider>); });
    const text = container.textContent;
    act(() => root.unmount());
    return { calls, text };
  };

  // Break: take whatever comes back for the audio. The stems are let go after half an hour: the error page went to the conversion.
  it('is not sent to the conversion once it is gone, and the window says why', async () => {
    const { calls, text } = await opened(async () => new Response('{"error":"Not found"}', { status: 404 }));
    expect(calls).toEqual(['/api/demucs/stems/x/vocals.wav']);
    expect(text).toContain('no longer there');
  });

  it('says "network error" when the Studio is stopped, not the browser\'s own words', async () => {
    const { text } = await opened(async () => { throw new TypeError('Failed to fetch'); });
    expect(text).toContain('Network error.');
    expect(text).not.toContain('Failed to fetch');
  });
});
