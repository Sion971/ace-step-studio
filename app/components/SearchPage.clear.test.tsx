// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { SearchPage } from './SearchPage';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// A search waits 300 ms after the last key. Cleared meanwhile, or replaced by a click on a genre, it was made all the same: its results
// came back over the page.
let container: HTMLDivElement;
let root: Root;
const asked: string[] = [];
beforeEach(async () => {
  asked.length = 0;
  localStorage.setItem('language', 'en');
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(String(input), 'http://x');
    const found = url.pathname === '/api/songs/search' || url.pathname === '/api/search';
    if (found) asked.push(url.searchParams.get('q')!);
    const songs = found ? [{ id: 'f', title: `found ${url.searchParams.get('q')}`, style: '', creator: 'me', audio_url: '/a.mp3', created_at: '2026-12-01T00:00:00Z' }] : [];
    return new Response(JSON.stringify({ songs, creators: [], playlists: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<I18nProvider><SearchPage /></I18nProvider>); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const input = () => container.querySelector('input')!;
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text);
  input().dispatchEvent(new Event('input', { bubbles: true }));
});
const pause = () => act(async () => { await new Promise((r) => setTimeout(r, 400)); });

it('the cross gives up the search that waits', async () => {
  await type('abc');
  await act(async () => { input().parentElement!.querySelector('button')!.click(); });
  await pause();
  expect([input().value, asked]).toEqual(['', []]);
});

it('a click on a genre takes the place of the search that waits', async () => {
  await type('abc');
  const genre = [...container.querySelectorAll('button')].find((b) => b.textContent === 'house')!;
  await act(async () => { genre.click(); });
  await pause();
  expect(asked).toEqual(['house']);
  expect(container.textContent).toContain('found house');
});
