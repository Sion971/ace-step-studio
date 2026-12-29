// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { SearchPage } from './SearchPage';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// A click on a style tag of a featured song copies it. The tick showed even when nothing was copied, and with no
// clipboard (the studio opened from another computer over plain http) the click threw.
describe('search page, copying a style tag', () => {
  let container: HTMLDivElement;
  let root: Root;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  const song = { id: 's1', title: 'Night Drive', style: 'synthwave, retro', creator: 'me', audio_url: '/a.mp3', is_public: true, created_at: '2026-12-01T00:00:00Z' };

  beforeEach(async () => {
    unhandled.length = 0;
    localStorage.setItem('language', 'en');
    process.on('unhandledRejection', onUnhandled);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const body = String(url).includes('/api/songs/public/featured') ? { songs: [song] } : String(url).includes('creators') ? { creators: [] } : { playlists: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><SearchPage /></I18nProvider>); });
    for (let i = 0; i < 50 && !tag(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  });
  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const tag = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('synthwave')) as HTMLButtonElement | undefined;
  const press = async () => {
    await act(async () => { tag()!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  };

  it('a refused copy shows no tick and leaves no unhandled error', async () => {
    expect(tag()).toBeDefined();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } }); // plain function: vi.fn marks a rejection handled
    await press();
    expect(unhandled).toEqual([]);
    expect(tag()!.querySelector('svg')).toBeNull();
  });

  it('no clipboard does not throw and shows no tick', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => { errors.push(e.error); e.preventDefault(); };
    window.addEventListener('error', onError);
    await press();
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
    expect(tag()!.querySelector('svg')).toBeNull();
  });

  it('a copy that works shows the tick', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async () => undefined } });
    await press();
    expect(tag()!.querySelector('svg')).not.toBeNull();
  });
});

describe('search page, the answers', () => {
  it('a slow answer does not replace the one asked after it, nor come back once the field is empty', async () => {
    localStorage.setItem('language', 'en');
    const answers: Record<string, (title: string) => void> = {};
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      const q = new URL(String(url), 'http://x').searchParams.get('q');
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (!String(url).includes('/api/search')) return Promise.resolve(json({ songs: [], creators: [], playlists: [] }));
      return new Promise((resolve) => { answers[q!] = (title) => resolve(json({ songs: [{ id: title, title, creator: 'me', created_at: '2026-12-01' }], creators: [], playlists: [] })); });
    }));
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><SearchPage /></I18nProvider>); });
    const input = container.querySelector('input')!;
    const type = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 330)); });
    };
    const answer = async (q: string, title: string) => { await act(async () => { answers[q](title); await new Promise((r) => setTimeout(r, 10)); }); };
    await type('slow');
    await type('fast');
    await answer('fast', 'Fast Song');
    expect(container.textContent).toContain('Fast Song');
    await answer('slow', 'Slow Song');
    expect(container.textContent).toContain('Fast Song');
    expect(container.textContent).not.toContain('Slow Song');
    await type('late');
    await type('');
    await answer('late', 'Late Song');
    expect(container.textContent).not.toContain('Late Song');
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
});
