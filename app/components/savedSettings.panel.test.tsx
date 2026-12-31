// @vitest-environment happy-dom
// The settings of the Create tab, saved on the server: what reopening the tab, a read that fails and a second tab do to them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import type { Song } from '../types';
import { en } from '../i18n/en';
import { forgetUnsentSettings } from '../services/savedSettings';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));

import { CreatePanel } from './CreatePanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the saved settings of the Create tab', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** What the server holds, and how many of the next reads or writes fail. */
  let stored: Record<string, unknown>;
  let failReads: number;
  let failWrites: number;
  /** Requests of this kind get no answer at all. */
  let silent: 'PUT' | 'GET' | null;
  let writes: Record<string, unknown>[];

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('ace-create-view', 'custom');
    forgetUnsentSettings();
    stored = {}; failReads = 0; failWrites = 0; silent = null; writes = [];
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      // Not a real Response: reading its body takes real time, which the fake clock does not wait for (failed on a slow machine).
      const json = (body: unknown, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });
      if (String(url).includes('/api/lora/status')) return json({ loaded: false });
      if (!String(url).includes('/api/settings')) return json({});
      if ((init?.method ?? 'GET') === silent) return new Promise(() => {});
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        await new Promise((r) => setTimeout(r, 20));
        if (failWrites-- > 0) return json({}, 500);
        writes.push(body);
        stored = { ...stored, ...body };
        return json(stored);
      }
      if (failReads-- > 0) return json({ error: 'busy' }, 500);
      const now = { ...stored };
      await new Promise((r) => setTimeout(r, 20));
      return json(now);
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
  });
  afterEach(async () => {
    act(() => root.unmount());
    await vi.advanceTimersByTimeAsync(100); // the closing tab sends its settings: answered here, not in the next test
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const onGenerate = vi.fn();
  const open = async (props: Record<string, unknown> = {}, settle = 100) => {
    onGenerate.mockClear();
    root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><CreatePanel onGenerate={onGenerate} isGenerating={false} {...props} /></I18nProvider>); });
    await wait(settle);
  };
  const close = async () => { await act(async () => { root.unmount(); }); };
  const language = () => container.querySelector<HTMLSelectElement>(`select[aria-label="${en.vocalLanguage}"]`)!;
  const choose = async (select: HTMLSelectElement, value: string) => {
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const sent = async () => {
    const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.startsWith(en.createButton))!;
    await act(async () => { button.click(); });
    await wait(50);
    return onGenerate.mock.calls[0][0];
  };
  it('thinking, switched off by a LoRA that went while the page was closed, comes back over the saved "off"', async () => {
    stored = { thinking: false };
    localStorage.setItem('ace-off-with-lora', JSON.stringify({ thinking: true, useAdg: false }));
    await open({ initialData: undefined }, 200);
    await wait(1500);
    expect(stored.thinking).toBe(true);
    expect(localStorage.getItem('ace-off-with-lora')).toBeNull();
    await close();
  });

  const song = {
    id: 's1', userId: 'u1', title: 'Le soleil', audioUrl: '/audio/s1.mp3', style: 'zouk', lyrics: '[Verse]\nla la', coverUrl: '', duration: '2:30',
    generationParams: { vocalLanguage: 'es', bpm: 92, keyScale: 'A minor', dcwMode: 'double', lmTopP: 0.5 }, createdAt: new Date(), tags: [],
  } as unknown as Song;

  it('"Reuse" from the library: the settings of the song win over the saved ones', async () => {
    stored = { vocalLanguage: 'it', bpm: 140, keyScale: 'D major', dcwMode: 'low', lmTopP: 0.8, timeSignature: '3' };
    await open({ initialData: { song, timestamp: 1 } });
    expect(await sent()).toMatchObject({ vocalLanguage: 'es', bpm: 92, keyScale: 'A minor', dcwMode: 'double', lmTopP: 0.5, timeSignature: '3' });
  });

  it('"Cover" from the library: the tempo, key and language of the song win over the saved ones', async () => {
    stored = { vocalLanguage: 'it', bpm: 140, keyScale: 'D major' };
    await open({ pendingAudioSelection: { target: 'source', url: '/audio/s1.mp3', title: 'Le soleil', mode: 'cover', meta: { title: 'Le soleil', style: 'zouk', lyrics: 'la la', bpm: 92, keyScale: 'A minor', language: 'es' } } });
    expect(await sent()).toMatchObject({ vocalLanguage: 'es', bpm: 92, keyScale: 'A minor' });
  });

  it('a read that fails replaces nothing on the server, and is made again', async () => {
    stored = { vocalLanguage: 'it', bpm: 140, keyScale: 'D major' };
    failReads = 1;
    await open({}, 1500);
    expect(stored).toEqual({ vocalLanguage: 'it', bpm: 140, keyScale: 'D major' });
    await wait(60_000);
    expect(language().value).toBe('it');
    expect(stored).toMatchObject({ vocalLanguage: 'it', bpm: 140, keyScale: 'D major' });
  });

  it('a read that keeps failing: only what is changed is sent', async () => {
    stored = { vocalLanguage: 'it', bpm: 140 };
    failReads = 1000;
    await open();
    await choose(language(), 'es');
    await wait(5000);
    expect(stored).toMatchObject({ vocalLanguage: 'es', bpm: 140 });
    failReads = 0;
    await wait(60_000);
    expect(language().value).toBe('es');
    expect(stored).toMatchObject({ vocalLanguage: 'es', bpm: 140 });
  });

  it('a setting changed just before leaving Create is there when coming back at once', async () => {
    stored = { vocalLanguage: 'it' };
    await open();
    await choose(language(), 'es');
    await close();
    await open();
    expect(language().value).toBe('es');
    await wait(3000);
    expect(stored.vocalLanguage).toBe('es');
  });

  it('a setting changed just before the page is reloaded is sent at once, by a request that outlives the page', async () => {
    stored = { vocalLanguage: 'it' };
    await open();
    await wait(2000);
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockClear();
    await choose(language(), 'es');
    window.dispatchEvent(new Event('pagehide'));
    // Before anything else runs: the page is going away.
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/settings');
    expect(init).toMatchObject({ method: 'PUT', keepalive: true });
    expect(JSON.parse(init.body)).toMatchObject({ vocalLanguage: 'es' });
    fetchMock.mockClear();
    window.dispatchEvent(new Event('pagehide')); // nothing new: the change is only sent again while it is not confirmed
    await wait(3000);
    fetchMock.mockClear();
    window.dispatchEvent(new Event('pagehide'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a write that fails is made again later', async () => {
    stored = { vocalLanguage: 'it' };
    await open();
    await wait(2000); // the first write: the settings the server did not have
    failWrites = 1;
    await choose(language(), 'es');
    await close();
    await open();
    expect(language().value).toBe('es');
    await wait(3000);
    expect(stored.vocalLanguage).toBe('es');
  });

  it('a write without an answer holds nothing back: the next opening goes on, with the change', async () => {
    stored = { vocalLanguage: 'it', bpm: 140 };
    await open();
    await choose(language(), 'es');
    silent = 'PUT';
    await close();
    await open({ pendingAudioSelection: { target: 'source', url: '/audio/s1.mp3', title: 'Le soleil', mode: 'cover', meta: { title: 'Le soleil', style: 'zouk', lyrics: 'la la', bpm: 92 } } }, 5000);
    expect(language().value).toBe('es');
    expect((await sent()).bpm).toBe(92);
    silent = null;
    await wait(10_000);
    expect(stored).toMatchObject({ vocalLanguage: 'es' });
  });

  it('a read without an answer does not keep a reused song waiting', async () => {
    silent = 'GET';
    await open({ initialData: { song, timestamp: 1 } }, 5000);
    expect(await sent()).toMatchObject({ vocalLanguage: 'es', bpm: 92 });
  });

  it('only what changed is sent: another tab keeps its own changes', async () => {
    await open();
    await wait(2000);
    stored = { ...stored, bpm: 111 }; // the other tab
    writes = [];
    await choose(language(), 'es');
    await wait(2000);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ vocalLanguage: 'es' });
    expect(writes[0]).not.toHaveProperty('bpm');
    expect(stored).toMatchObject({ vocalLanguage: 'es', bpm: 111 });
  });

  it('the vocal language still follows the page when that one changed while Create was closed', async () => {
    stored = { vocalLanguage: 'fr', pageLanguage: 'fr' };
    await open();
    expect(language().value).toBe('en');
    await close();
    await wait(100);
    stored = { vocalLanguage: 'es', pageLanguage: 'fr' }; // chosen by hand
    await open();
    expect(language().value).toBe('es');
  });
});
