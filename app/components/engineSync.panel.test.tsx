// @vitest-environment happy-dom
// What the Create panel learns from the engine and does with it: the model shown, the language model (LM), the state
// of the engine, the length allowed, applying the LM settings. Written before taking the model and LM handling out of
// CreatePanel (useEngineModel / useLmState): the panel must behave the same before and after.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));
const applyLmSettings = vi.fn();
vi.mock('../services/lmSwitch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/lmSwitch')>()),
  applyLmSettings: (...args: unknown[]) => applyLmSettings(...args),
}));

import { CreatePanel } from './CreatePanel';
import { noteModelChoice } from '../services/modelChoice';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const TURBO = 'acestep-v15-xl-turbo-bf16';
const BASE = 'acestep-v15-xl-base-bf16';
const LM17 = 'acestep-5Hz-lm-1.7B';
const LM06 = 'acestep-5Hz-lm-0.6B';

/** What the server answers; each test changes it between two polls. */
let server: {
  down: boolean;
  status: Record<string, unknown>;
  models: Record<string, unknown>;
  limits: Record<string, unknown>;
  /** Downloads under way on the server (GET /download-status). */
  downloads: Array<{ model: string; percent: number | null }>;
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

let hang = false;
/** The models list does not answer (the server scanning a slow disk), while the state does. */
let hangModels = false;
let releaseHang: () => void = () => {};
/** The models list answers only when released (a list slower than the download status). */
let slowModels: Array<() => void> | null = null;
const calls = (part: string) => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([u]) => String(u).includes(part)).length;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  noteModelChoice(null);
  slowModels = null;
  localStorage.clear();
  localStorage.setItem('ace-style', 'piano ballad');
  server = {
    down: false,
    status: { state: 'ready', activeModel: TURBO, connected: true, activeLmModel: '', activeLmBackend: 'pt' },
    models: { models: [{ name: TURBO, is_active: true, is_preloaded: true }], lm_models: [{ name: LM17, downloaded: true }, { name: LM06, downloaded: true }] },
    limits: { max_duration_with_lm: 600, max_duration_without_lm: 300, max_songs_with_lm: 2, max_songs_without_lm: 4 },
    downloads: [],
  };
  applyLmSettings.mockReset();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  hang = false;
  hangModels = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/model-status')) {
      if (server.down) throw new TypeError('Failed to fetch');
      // An engine that does not answer: the request waits until the panel gives it up.
      if (hang) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          releaseHang = () => _resolve(json(server.status));
        });
      }
      return json(server.status);
    }
    if (u.includes('/api/generate/models')) {
      if (slowModels) return new Promise<Response>((resolve) => slowModels!.push(() => resolve(json(server.models))));
      if (hangModels) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }
      return json(server.models);
    }
    if (u.includes('/api/generate/limits')) return json(server.limits);
    if (u.includes('/api/generate/download-status')) return json({ downloads: server.downloads });
    return json({});
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const flush = async () => {
  await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
};
/** One poll of the engine's state (every 2 s). */
const poll = async () => {
  await act(async () => { vi.advanceTimersByTime(2100); });
  await flush();
};
const render = async (props: Partial<React.ComponentProps<typeof CreatePanel>> = {}) => {
  const onGenerate = (props.onGenerate as unknown as ReturnType<typeof vi.fn> | undefined) ?? vi.fn();
  await act(async () => {
    root.render(<I18nProvider><CreatePanel isGenerating={false} {...props} onGenerate={onGenerate as any} /></I18nProvider>);
  });
  await flush();
  return onGenerate;
};
const generate = async (onGenerate: ReturnType<typeof vi.fn>) => {
  const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.startsWith(en.createButton))!;
  await act(async () => { button.click(); });
  await flush();
  return onGenerate.mock.calls[onGenerate.mock.calls.length - 1][0];
};
const reuse = (generationParams: Record<string, unknown>) => ({
  song: { id: 's1', title: 'Old song', style: 'piano ballad', lyrics: '', generationParams } as any,
  timestamp: Date.now(),
});
const openAdvanced = async () => {
  const header = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes(en.advancedSettings))!;
  await act(async () => { header.click(); });
};
const applyButton = () => Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes(en.applyLmSettings));

describe('the language model follows the engine', () => {
  it('takes the LM the engine runs, and thinking only works while one is loaded', async () => {
    server.status = { ...server.status, activeLmModel: LM17, activeLmBackend: 'vllm' };
    const onGenerate = await render({ initialData: reuse({ thinking: true }) });
    await poll();
    expect(await generate(onGenerate)).toMatchObject({ lmModel: LM17, lmBackend: 'vllm', thinking: true });

    server.status = { ...server.status, activeLmModel: '' };
    await poll();
    expect(await generate(onGenerate)).toMatchObject({ thinking: false });
  });

  it('a reused song keeps its LM until its settings are applied, then the engine\'s is read again', async () => {
    localStorage.setItem('acestep.llm.useOpenRouter', 'false');
    server.status = { ...server.status, activeLmModel: LM17, activeLmBackend: 'vllm' };
    applyLmSettings.mockResolvedValue({ ok: true });
    const onGenerate = await render({ initialData: reuse({ ditModel: TURBO, lmModel: LM06, lmBackend: 'pt' }) });
    await poll();
    expect(await generate(onGenerate)).toMatchObject({ lmModel: LM06, lmBackend: 'pt' });

    await openAdvanced();
    await act(async () => { applyButton()!.click(); });
    await flush();
    expect(applyLmSettings).toHaveBeenCalledWith(expect.objectContaining({ token: 'tok', selectedModel: TURBO, lmModel: LM06, lmBackend: 'pt' }));
    await poll();
    expect(await generate(onGenerate)).toMatchObject({ lmModel: LM17, lmBackend: 'vllm' });
  });

  it('a failed apply says why, then the message goes after 15 s', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    localStorage.setItem('acestep.llm.useOpenRouter', 'false');
    applyLmSettings.mockResolvedValue({ ok: false, stage: 'switch', reason: 'boom' });
    await render({ initialData: reuse({ ditModel: TURBO, lmModel: LM06 }) });
    await openAdvanced();
    await act(async () => { applyButton()!.click(); });
    await flush();
    expect(container.textContent).toContain('Could not load LM 0.6B: boom');
    expect(applyButton()!.disabled).toBe(false); // the switch status is cleared
    await act(async () => { vi.advanceTimersByTime(15100); });
    expect(container.textContent).not.toContain('Could not load LM 0.6B');
  });
});

describe('the number of variations follows what the card takes', () => {
  const slider = () => container.querySelector<HTMLInputElement>(`input[type="range"][aria-label="${en.variations}"]`)!;
  const button = () => Array.from(container.querySelectorAll('button')).find(b => b.textContent?.startsWith(en.createButton))!.textContent;

  it('4 asked, 2 at once with the language model: the slider, the button and the request say 2, and why', async () => {
    const onGenerate = await render();
    await poll();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider(), '4');
      slider().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(button()).toContain('(4 ');
    server.status = { ...server.status, activeLmModel: LM17 };
    await poll();
    expect([slider().max, slider().value]).toEqual(['2', '2']);
    expect(button()).toContain('(2 ');
    expect(container.textContent).toContain('2 songs at once');
    expect(container.textContent).toContain('Custom view'); // the Simple view has no advanced settings
    expect(await generate(onGenerate)).toMatchObject({ batchSize: 2 });

    // Without the language model the card takes the 4 that were asked.
    server.status = { ...server.status, activeLmModel: '' };
    await poll();
    expect([slider().max, slider().value]).toEqual(['4', '4']);
    expect(container.textContent).not.toContain('songs at once');
    expect(await generate(onGenerate)).toMatchObject({ batchSize: 4 });
  });

  it('one song at once: nothing to choose', async () => {
    server.limits = { ...server.limits, max_songs_with_lm: 1, max_songs_without_lm: 1 };
    const onGenerate = await render();
    await poll();
    expect([slider().value, slider().disabled]).toEqual(['1', true]);
    expect(container.textContent).toContain('one song at a time');
    expect(await generate(onGenerate)).toMatchObject({ batchSize: 1 });
  });

  it('a card that takes more than 4 still offers 4', async () => {
    server.limits = { ...server.limits, max_songs_with_lm: 8, max_songs_without_lm: 8 };
    await render();
    await poll();
    expect(slider().max).toBe('4');
  });
});

describe('the model shown follows the engine', () => {
  it('shows the model the engine is loading, and says when the engine is off', async () => {
    const onGenerate = await render();
    server.status = { state: 'loading', model: BASE, connected: true };
    await poll();
    expect(container.textContent).toContain(en.modelLoading);
    expect(await generate(onGenerate)).toMatchObject({ ditModel: BASE });

    server.down = true;
    await poll();
    expect(container.textContent).toContain(en.backendOff);
    server.down = false;
    server.status = { state: 'ready', activeModel: BASE, connected: true };
    await poll();
    expect(container.textContent).not.toContain(en.backendOff);
  });

  it('reads the active model again when a generation ends', async () => {
    const onGenerate = vi.fn();
    await render({ onGenerate: onGenerate as any });
    expect(await generate(onGenerate)).toMatchObject({ ditModel: TURBO });
    server.models = { ...server.models, models: [{ name: BASE, is_active: true, is_preloaded: true }] };
    await render({ onGenerate: onGenerate as any, isGenerating: true });
    await render({ onGenerate: onGenerate as any, isGenerating: false });
    expect(await generate(onGenerate)).toMatchObject({ ditModel: BASE, inferenceSteps: 50 });
  });
});

describe('the song length follows the LM loaded in the engine', () => {
  it('allows the longer length with an LM, the shorter one without', async () => {
    server.status = { ...server.status, activeLmModel: LM17 };
    const onGenerate = await render();
    await poll();
    await render({ onGenerate: onGenerate as any, initialData: reuse({ duration: 500 }) });
    expect(await generate(onGenerate)).toMatchObject({ duration: 500 });

    server.status = { ...server.status, activeLmModel: '' };
    await poll();
    expect(await generate(onGenerate)).toMatchObject({ duration: 300 });
  });
});

describe('the poll of the engine', () => {
  it('waits for an answer before asking again', async () => {
    await render();
    hang = true;
    await poll();
    await poll();
    await poll();
    expect(calls('/model-status')).toBe(1); // one request in flight, not three
    hang = false;
    releaseHang();
    await flush();
    await poll();
    expect(calls('/model-status')).toBe(2);
  });

  it('gives up a request that never answers, says the engine is off, then asks again', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    await render();
    await poll(); // the engine answers once ("Backend off" is what the panel shows until then)
    expect(container.textContent).not.toContain(en.backendOff);
    hang = true;
    await poll();
    await act(async () => { vi.advanceTimersByTime(7000); });
    await flush();
    expect(container.textContent).not.toContain(en.backendOff); // still waiting
    await act(async () => { vi.advanceTimersByTime(1000); });
    await flush();
    expect(container.textContent).toContain(en.backendOff); // given up after 8 s
    hang = false;
    await poll();
    expect(calls('/model-status')).toBe(3);
    expect(container.textContent).not.toContain(en.backendOff);
  });

  it('a models list without answer does not make the engine look off, and is read again', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    await render();
    await poll(); // the engine answers, the list is read
    expect(container.textContent).not.toContain(en.backendOff);
    const before = calls('/api/generate/models');
    hangModels = true;
    server.status = { ...server.status, activeLmModel: LM17 }; // the state changed: the list is asked
    await poll();
    expect(calls('/api/generate/models')).toBe(before + 1);
    await act(async () => { vi.advanceTimersByTime(8000); });
    await flush();
    expect(container.textContent).not.toContain(en.backendOff); // the state answered: the engine is there
    hangModels = false;
    await poll();
    expect(calls('/api/generate/models')).toBe(before + 2); // not read the first time: asked again
    await poll();
    expect(calls('/api/generate/models')).toBe(before + 2); // read: not asked again
    expect(container.textContent).not.toContain(en.backendOff);
  });

  it('reads the models list when the engine changes, not at each poll', async () => {
    await render();
    const atStart = calls('/api/generate/models'); // the read at mount
    await poll(); // first state seen: read
    await poll();
    await poll();
    await poll();
    expect(calls('/api/generate/models')).toBe(atStart + 1);
    server.status = { ...server.status, activeLmModel: LM17 };
    await poll();
    expect(calls('/api/generate/models')).toBe(atStart + 2);
  });
});

describe('OpenRouter', () => {
  it('is on until the user turns it off, and the choice is kept', async () => {
    await render();
    expect(localStorage.getItem('acestep.llm.useOpenRouter')).toBe('true');
    localStorage.setItem('acestep.llm.useOpenRouter', 'false');
    act(() => root.unmount());
    root = createRoot(container);
    await render();
    expect(localStorage.getItem('acestep.llm.useOpenRouter')).toBe('false');
  });
});


describe('a model download under way when the panel opens (the user left the Create tab and came back, or reloaded)', () => {
  const XLSFT = 'acestep-v15-xl-sft';
  const shown = () => container.querySelector('[data-testid="model-switch-status"]')?.textContent ?? null;

  it('shows again, with how far it is, then goes when the download ends', async () => {
    server.downloads = [{ model: XLSFT, percent: 45 }];
    await render();
    expect(shown()).toBe('Downloading XL SFT... 45%');
    server.downloads = [{ model: XLSFT, percent: 80 }];
    await poll();
    expect(shown()).toBe('Downloading XL SFT... 80%');
    server.downloads = [];
    await poll();
    expect(shown()).toBeNull();
  });

  it('keeps the model being downloaded as the chosen one when this page chose it, though the engine still runs another', async () => {
    noteModelChoice(XLSFT);
    server.downloads = [{ model: XLSFT, percent: null }];
    const onGenerate = await render();
    await poll();
    expect(shown()).toBe('Downloading XL SFT...');
    expect(await generate(onGenerate)).toMatchObject({ ditModel: XLSFT });
  });

  it('a models list answering after the download status does not take the chosen model back to the engine\'s', async () => {
    noteModelChoice(XLSFT);
    server.downloads = [{ model: XLSFT, percent: 5 }];
    slowModels = [];
    const onGenerate = await render();
    expect(shown()).toBe('Downloading XL SFT... 5%');
    const pending = slowModels;
    slowModels = null;
    await act(async () => { pending.forEach((release) => release()); });
    await flush();
    expect(await generate(onGenerate)).toMatchObject({ ditModel: XLSFT });
  });

  it('after a reload (no choice known in the page), shows the download but keeps the model the engine runs', async () => {
    server.downloads = [{ model: XLSFT, percent: 10 }];
    const onGenerate = await render();
    await poll();
    expect(shown()).toBe('Downloading XL SFT... 10%');
    expect(await generate(onGenerate)).toMatchObject({ ditModel: TURBO });
  });
});
