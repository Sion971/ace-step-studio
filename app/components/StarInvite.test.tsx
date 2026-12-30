// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { StarInvite } from './StarInvite';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const DAY = 86_400_000;
let box: HTMLDivElement;
let root: Root;
/** The Studio opened, `day` days after the first time, with so many songs. */
const open = async (songs: number, day = 0) => {
  act(() => root?.unmount());
  vi.setSystemTime(new Date(2027, 0, 1).getTime() + day * DAY);
  root = createRoot(box);
  await act(async () => { root.render(<I18nProvider><StarInvite songCount={songs} /></I18nProvider>); });
};
const card = () => box.querySelector('[data-testid="star-invite"]');
const press = (text: string) => act(async () => { [...box.querySelectorAll<HTMLElement>('button, a')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)!.trim() === text)!.click(); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  localStorage.clear(); localStorage.setItem('language', 'en');
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.useRealTimers(); });

it('asks nothing before five songs are made', async () => {
  await open(4);
  expect(card()).toBeNull();
  await open(5);
  expect(card()!.textContent).toContain('GitHub');
});

it('opens the page of the project, and never asks again', async () => {
  await open(5);
  const link = card()!.querySelector('a')!;
  expect([link.href, link.target, link.rel]).toEqual(['https://github.com/Sion971/ace-step-studio', '_blank', 'noopener noreferrer']);
  link.addEventListener('click', (e) => e.preventDefault());
  await press('Give a star');
  expect(card()).toBeNull();
  await open(50, 400);
  expect(card()).toBeNull();
});

it('"No, thanks" is for good', async () => {
  await open(5);
  await press('No, thanks');
  await open(50, 400);
  expect(card()).toBeNull();
});

it('"Later" asks again two weeks after, and twice at most', async () => {
  for (const [day, isAsked] of [[0, true], [13, false], [14, true], [20, false], [29, true]] as const) {
    await open(5, day);
    expect(card() !== null, `day ${day}`).toBe(isAsked);
    if (isAsked) await press('Later');
    expect(card()).toBeNull();
  }
  await open(5, 400);
  expect(card()).toBeNull();
});

it('left without an answer, it does not come back at each opening', async () => {
  await open(5, 0);
  expect(card()).not.toBeNull();
  for (const day of [0, 1, 13]) { await open(5, day); expect(card(), `day ${day}`).toBeNull(); }
  await open(5, 14); expect(card()).not.toBeNull();
  await open(5, 28); expect(card()).not.toBeNull();
  await open(5, 400); expect(card()).toBeNull();
});
