// @vitest-environment happy-dom
// A new install: OpenRouter is on by default and has no key. A description in the Simple view must become a song through the local
// language model; without one, the page says what is missing instead of doing nothing.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import { llmStorage } from '../services/llm/storage';

const orGenerate = vi.fn();
vi.mock('../services/llm/openrouter', () => ({ OpenRouterProvider: class { generate() { return orGenerate(); } } }));
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));

import { CreatePanel } from './CreatePanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let engine: Record<string, unknown>;
let favorite: object[] = [];
let saved: object = {};
const READY = { state: 'ready', connected: true, activeModel: 'acestep-v15-turbo', activeLmModel: 'acestep-5Hz-lm-1.7B', activeLmBackend: 'pt' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  localStorage.clear();
  localStorage.setItem('ace-createView', 'simple');
  localStorage.setItem('ace-songDescription', 'a calm gospel song');
  orGenerate.mockReset();
  favorite = [];
  saved = {};
  engine = READY;
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input);
    const body = url.includes('create-sample') ? { caption: 'local gospel', lyrics: '[Verse]\nlocal words', bpm: 0, duration: 0 }
      : url.includes('saved-styles') ? { styles: favorite }
      : url.includes('/api/settings') ? saved
      : url.includes('/model-status') ? engine : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const render = async () => {
  const onGenerate = vi.fn();
  await act(async () => { root.render(<I18nProvider><CreatePanel onGenerate={onGenerate} isGenerating={false} /></I18nProvider>); });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); // the panel's first reading of the engine
  for (let i = 0; i < 3; i++) await flush();
  return onGenerate;
};
const create = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.startsWith(en.createButton))!;
const click = async () => { await act(async () => { create().click(); }); for (let i = 0; i < 3; i++) await flush(); };

describe('a description on a new install, OpenRouter on without a key', () => {
  it('is written out by the local language model, and the page says so', async () => {
    const onGenerate = await render();
    expect(llmStorage.getUseOpenRouter()).toBe(true);
    expect(container.textContent).toContain(en.hintPreflightLocalActive);
    await click();
    expect(orGenerate).not.toHaveBeenCalled();
    expect(onGenerate.mock.calls[0]?.[0]).toMatchObject({ style: 'local gospel', lyrics: '[Verse]\nlocal words' });
  });

  it('goes to OpenRouter as soon as a key and a model are set', async () => {
    await render();
    await act(async () => { llmStorage.setOpenRouter({ apiKey: 'key' }); });
    expect(container.textContent).toContain(en.hintPreflightLocalActive);
    await act(async () => { llmStorage.setOpenRouter({ model: 'some/model' }); });
    expect(container.textContent).toContain(en.hintPreflightActive);
  });

  it('without a local model: Create is greyed and what to do is said', async () => {
    engine = { ...READY, activeLmModel: '' };
    await render();
    expect(create().disabled).toBe(true);
    expect(container.textContent).toContain(en.errNothingToGenerate);
  });

  it('while the engine starts: says to wait, not that something is missing', async () => {
    engine = { state: 'starting', connected: false };
    await render();
    expect(create().disabled).toBe(true);
    expect(container.textContent).toContain(en.waitLocalLm);
    expect(container.textContent).not.toContain(en.errNothingToGenerate);
  });
});

it('on Auto, the local model is asked for the language of the page', async () => {
  localStorage.setItem('language', 'fr');
  saved = { vocalLanguage: 'unknown' };
  await render();
  const button = Array.from(container.querySelectorAll('button')).find((b) => /^(Créer|Create)/.test(b.textContent ?? '') && b.className.includes('h-12'))!;
  await act(async () => { button.click(); });
  await flush();
  const asked = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes('create-sample'))!;
  expect(JSON.parse(String(asked[1]!.body))).toMatchObject({ vocalLanguage: 'fr' });
});

it('an engine that stopped for good is said, instead of a start without end', async () => {
  engine = { state: 'idle', connected: false, stopped: 'failed' };
  await render();
  expect(container.textContent).toContain(en.engineStoppedSeeTerminal);
  expect(container.textContent).not.toContain(en.engineStarting);
  expect(container.textContent).not.toContain(en.waitLocalLm);
});

it('the vocals start in the language of the page', async () => {
  localStorage.setItem('language', 'fr');
  await render();
  const select = Array.from(container.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'yue'))!;
  expect(select.value).toBe('fr');
});

it('OpenRouter that fails with nothing typed says that nothing was started', async () => {
  llmStorage.setOpenRouter({ apiKey: 'refused', model: 'some/model' });
  orGenerate.mockRejectedValue(new Error('401'));
  const onGenerate = await render();
  await click();
  expect(onGenerate).not.toHaveBeenCalled();
  expect(container.textContent).toContain(en.errPreflightFailed);
  expect(container.textContent).not.toContain(en.warnPreflightFailed);
  // What happened at the click stays true once the Custom view, with a style typed, could send something.
  localStorage.setItem('ace-style', 'zouk');
  const custom = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === en.custom)!;
  await act(async () => { custom.click(); });
  const box = Array.from(container.querySelectorAll('textarea')).at(-1)!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'zouk'); box.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(box.value).toBe('zouk');
  expect(container.textContent).toContain(en.errPreflightFailed);
});

it('an empty Style box takes the favorite style, as it says, also with a vocal gender chosen', async () => {
  localStorage.setItem('ace-createView', 'custom');
  localStorage.setItem('ace-songDescription', '');
  localStorage.setItem('ace-lyrics', '[Verse]\nmy words');
  favorite = [{ id: 's1', name: 'Zouk', style: 'slow zouk', favorite: true }];
  engine = { ...READY, activeLmModel: '' };
  saved = { vocalGender: 'male' };
  const onGenerate = await render();
  await click();
  expect(onGenerate.mock.calls[0]?.[0].style).toBe('slow zouk\nMale vocals');
});

it('the AI buttons use the local model too, as long as OpenRouter has no key', async () => {
  localStorage.setItem('ace-createView', 'custom');
  localStorage.setItem('ace-style', 'gospel');
  await render();
  const button = container.querySelector<HTMLButtonElement>(`button[title="${en.aiGenerate}"]`)!;
  await act(async () => { button.click(); });
  await flush();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('create-sample'))).toBe(true);
  expect(orGenerate).not.toHaveBeenCalled();
});
