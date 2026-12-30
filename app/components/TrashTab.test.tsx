// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { TrashTab } from './TrashTab';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let inBin: { id: string; title: string; days_left: number; bytes: number; audio_url?: string | null }[];
const player = { isPlaying: false, volume: 0.4, pause: vi.fn() };
const sound = { play: vi.fn(async () => {}), pause: vi.fn() };
const sounds: { src: string; volume: number; onended?: () => void }[] = [];
const draw = (isPlaying = false) => act(async () => { root.render(<I18nProvider><TrashTab onRestored={onRestored} player={{ ...player, isPlaying }} /></I18nProvider>); });
let posts: [string, unknown][];
let refused: boolean;
let failed: number;
const onRestored = vi.fn();
const button = (name: string, n = 0) => [...container.querySelectorAll('button')].filter((b) => (b.getAttribute('aria-label') || b.textContent)!.trim() === name)[n];
const click = (name: string, n = 0) => act(async () => { button(name, n).click(); });

beforeEach(async () => {
  localStorage.setItem('language', 'en');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onRestored.mockReset();
  inBin = [{ id: 'a', title: 'First', days_left: 30, bytes: 2_000_000, audio_url: '/audio/a.mp3' }, { id: 'b', title: 'Second', days_left: 1, bytes: 1_000_000 }];
  posts = []; refused = false; failed = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (refused) throw new TypeError('Failed to fetch');
    if (init?.method !== 'POST') return Response.json({ songs: inBin, bytes: inBin.reduce((n, s) => n + s.bytes, 0), days: 30 });
    const { ids } = JSON.parse(String(init.body)) as { ids?: string[] };
    posts.push([url, ids]);
    if (!failed) inBin = inBin.filter((s) => ids && !ids.includes(s.id));
    return Response.json(url.endsWith('restore') ? { restored: 1, failed } : { removed: 1, failed });
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  sounds.length = 0; player.pause.mockReset(); sound.play.mockReset().mockResolvedValue(undefined); sound.pause.mockReset();
  vi.stubGlobal('Audio', class { volume = 1; onended?: () => void; play = sound.play; pause = sound.pause; constructor(public src: string) { sounds.push(this); } });
  await draw();
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('shows the songs, the days they have left and the room they take', () => {
  expect(container.textContent).toContain('First');
  expect(container.textContent).toContain('30 days left');
  expect(container.textContent).toContain('last day');
  expect(container.textContent).toContain('3.0 MB');
});

it('a restored song leaves the bin and the library is read again', async () => {
  await click('Restore');
  expect(posts).toEqual([['/api/trash/restore', ['a']]]);
  expect(container.textContent).not.toContain('First');
  expect(onRestored).toHaveBeenCalledTimes(1);
});

it('nothing is deleted for good before it is confirmed', async () => {
  await click('Delete for good', 1);
  expect(posts).toEqual([]);
  expect(container.textContent).toContain('Second');
  await act(async () => { [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Delete for good').pop()!.click(); });
  expect(posts).toEqual([['/api/trash/empty', ['b']]]);
  expect(container.textContent).not.toContain('Second');
});

it('the whole bin is emptied after a confirmation', async () => {
  await click('Empty the bin');
  expect(posts).toEqual([]);
  await act(async () => { [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Empty the bin').pop()!.click(); });
  expect(posts).toEqual([['/api/trash/empty', undefined]]);
  expect(container.textContent).toContain('The bin is empty');
});

it('a server that does not answer, or a file in use, is said', async () => {
  failed = 1;
  await click('Empty the bin');
  await act(async () => { [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Empty the bin').pop()!.click(); });
  expect(container.textContent).toContain('in use');
  expect(container.textContent).toContain('First');
  refused = true;
  await click('Restore');
  expect(container.textContent).toContain('Network error.');
  expect(onRestored).not.toHaveBeenCalled();
});

it('a song can be listened to before it is restored, at the volume of the player, which stops', async () => {
  await click('Play');
  expect(sounds).toMatchObject([{ src: '/audio/a.mp3', volume: 0.4 }]);
  expect(player.pause).toHaveBeenCalledTimes(1);
  await click('Stop');
  expect(sound.pause).toHaveBeenCalled();
  await click('Play');
  await act(async () => { sounds.at(-1)!.onended!(); });
  expect(button('Play')).toBeTruthy();
});

it('what plays stops with the player, with the window, and with its song', async () => {
  await click('Play');
  sound.pause.mockReset();
  await draw(true); // a song started in the player
  expect(sound.pause).toHaveBeenCalledTimes(1);
  await draw(false);
  await click('Play');
  await click('Restore');
  expect(sound.pause).toHaveBeenCalledTimes(2);
  inBin = [{ id: 'c', title: 'Third', days_left: 3, bytes: 1, audio_url: '/audio/c.mp3' }];
  await click('Restore');
  await click('Play');
  act(() => root.render(null));
  expect(sound.pause).toHaveBeenCalledTimes(3);
});

it('a sound that cannot be played is said', async () => {
  sound.play.mockRejectedValueOnce(new DOMException('no', 'NotSupportedError'));
  await click('Play');
  expect(container.querySelector('[role="alert"]')!.textContent).toBe('The recording could not be played.');
  expect(button('Play')).toBeTruthy();
});

it('a project of the editor says what it is, and has nothing to play', async () => {
  inBin = [{ id: 'project_1', title: 'My mix', days_left: 9, bytes: 5, audio_url: null }];
  await click('Restore');
  expect(container.textContent).toContain('Editor project');
  expect(button('Play')).toBeUndefined();
});

it('a LoRA says what it is', async () => {
  inBin = [{ id: 'lora_1', title: 'rap', days_left: 9, bytes: 5, audio_url: null }];
  await click('Restore');
  expect(container.textContent).toContain('LoRA • ');
});

it('says when something could not be brought back', async () => {
  failed = 1;
  await click('Restore');
  expect(container.querySelector('[role="alert"]')!.textContent).toContain('in use');
  expect(onRestored).toHaveBeenCalled();
});
