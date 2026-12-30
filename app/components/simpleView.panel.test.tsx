// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import { llmStorage } from '../services/llm/storage';

// The OpenRouter pre-flight writes a French house draft (see the last test).
vi.mock('../services/llm/openrouter', () => ({
  OpenRouterProvider: class {
    async generate() {
      return { title: 'Laisse aller', caption: 'groovy French house, funky bass', lyrics: '[Verse]\nLaisse aller', tags: [],
        bpm: 120, keyScale: 'D minor', timeSignature: '4', durationSec: 278, coverPrompt: '' };
    }
  },
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));

import { CreatePanel } from './CreatePanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// The Simple view hides the style, lyrics and title fields: a generation from it must not use what they hold.
describe('Simple view and the hidden Custom fields', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('ace-style', 'hidden style from Custom');
    localStorage.setItem('ace-lyrics', '[Verse]\nhidden words');
    localStorage.setItem('ace-title', 'Hidden title');
    localStorage.setItem('ace-songDescription', 'a calm gospel song');
    llmStorage.setUseOpenRouter(false); // no pre-flight here: no OpenRouter, no language model loaded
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

  const render = async (view: 'simple' | 'custom') => {
    localStorage.setItem('ace-createView', view);
    const onGenerate = vi.fn();
    await act(async () => {
      root.render(<I18nProvider><CreatePanel onGenerate={onGenerate} isGenerating={false} /></I18nProvider>);
    });
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.startsWith(en.createButton))!;
    return { onGenerate, button };
  };

  it('Simple: the hidden style and lyrics do not count, so the description alone cannot be sent here', async () => {
    const { onGenerate, button } = await render('simple');
    expect(button.disabled).toBe(true);
    await act(async () => { button.click(); });
    expect(onGenerate).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="create-simple-hidden"]')).toBeNull();
  });

  it('Custom: the same fields are what the generation is made of', async () => {
    const { onGenerate, button } = await render('custom');
    expect(button.disabled, button.title).toBe(false);
    await act(async () => { button.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(onGenerate.mock.calls[0][0]).toMatchObject({ style: expect.stringContaining('hidden style from Custom'), title: 'Hidden title' });
  });

  /** The Simple view with a pre-flight, the quick settings saved as `saved`. */
  const sentFromSimple = async (saved: Record<string, unknown>, title: string) => {
    localStorage.setItem('ace-createView', 'simple');
    localStorage.setItem('ace-title', title);
    llmStorage.setUseOpenRouter(true);
    llmStorage.setOpenRouter({ apiKey: 'key', model: 'some/model' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(
      JSON.stringify(String(url).includes('/api/settings') ? saved : {}),
      { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const onGenerate = vi.fn();
    await act(async () => {
      root.render(<I18nProvider><CreatePanel onGenerate={onGenerate} isGenerating={false} /></I18nProvider>);
    });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.startsWith(en.createButton))!;
    expect(button.disabled, button.title).toBe(false);
    await act(async () => { button.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(onGenerate).toHaveBeenCalledTimes(1);
    return onGenerate.mock.calls[0][0];
  };

  it('Simple: the title and the quick settings are shown there, so what they say is sent', async () => {
    const sent = await sentFromSimple({ bpm: 140, keyScale: 'A minor', timeSignature: '3', duration: 59 }, 'Mon Titre');
    expect([sent.title, sent.bpm, sent.keyScale, sent.timeSignature, sent.duration]).toEqual(['Mon Titre', 140, 'A minor', '3', 59]);
    expect(sent.style).toContain('French house'); // the style and the lyrics are hidden: those of the draft
    expect(sent.lyrics).toContain('Laisse aller');
  });

  it('Simple: what is left on Auto comes from the draft', async () => {
    const sent = await sentFromSimple({ bpm: 0, keyScale: '', timeSignature: '', duration: -1 }, '');
    expect([sent.title, sent.bpm, sent.keyScale, sent.duration]).toEqual(['Laisse aller', 120, 'D minor', 278]);
  });

  it('a song loaded from its menu (Reuse, Cover) opens the Custom view, where its fields are', async () => {
    const song = { id: 's', title: 'Le soleil', style: 'zouk', lyrics: '[Verse]\nle soleil', generationParams: {} } as any;
    for (const props of [{ initialData: { song, timestamp: 1 } }, { pendingAudioSelection: { target: 'source' as const, url: '/audio/a.mp3', title: 'Le soleil', mode: 'cover' as const } }]) {
      localStorage.setItem('ace-createView', 'simple');
      act(() => root.unmount());
      root = createRoot(container);
      const applied = vi.fn();
      await act(async () => {
        root.render(<I18nProvider><CreatePanel onGenerate={vi.fn()} isGenerating={false} onInitialDataApplied={applied} {...props} /></I18nProvider>);
      });
      expect(container.querySelector(`textarea[placeholder="${en.lyricsPlaceholder}"]`), Object.keys(props)[0]).not.toBeNull();
      expect(localStorage.getItem('ace-createView')).toBe('custom');
      // Told once: coming back to Create later must not put the song over what was typed since.
      if ('initialData' in props) expect(applied).toHaveBeenCalledTimes(1);
    }
  });
});
