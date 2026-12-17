// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));

import { CreatePanel } from './CreatePanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// The settings of a model come with it when it is chosen: at start, and when the engine is found running another one.
describe('model settings follow the model chosen', () => {
  let container: HTMLDivElement;
  let root: Root;
  let active = 'acestep-v15-xl-turbo-bf16';

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('ace-style', 'piano ballad');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).includes('/model-status') ? { state: 'ready', activeModel: active, connected: true } : {}),
    { status: 200, headers: { 'Content-Type': 'application/json' } })));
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

  const generate = async (onGenerate: ReturnType<typeof vi.fn>) => {
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.startsWith(en.createButton))!;
    await act(async () => { button.click(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    return onGenerate.mock.calls[onGenerate.mock.calls.length - 1][0];
  };

  it('starts with the Turbo settings, then takes the Base settings when the engine is found running Base', async () => {
    const onGenerate = vi.fn();
    await act(async () => {
      root.render(<I18nProvider><CreatePanel onGenerate={onGenerate} isGenerating={false} /></I18nProvider>);
    });
    expect(await generate(onGenerate)).toMatchObject({ ditModel: 'acestep-v15-xl-turbo-bf16', inferenceSteps: 8, shift: 3, useAdg: false });

    active = 'acestep-v15-xl-base-bf16';
    await act(async () => { vi.advanceTimersByTime(2100); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(await generate(onGenerate)).toMatchObject({ ditModel: 'acestep-v15-xl-base-bf16', inferenceSteps: 50, shift: 1, useAdg: true });
  });

  it('a merge starts from the steps and guidance judged best by ear, not from the Base defaults', async () => {
    const onGenerate = vi.fn();
    await act(async () => {
      root.render(<I18nProvider><CreatePanel onGenerate={onGenerate} isGenerating={false} /></I18nProvider>);
    });
    // XL SFT+Turbo, 2026-12-09: 24 steps clearly above 8 (lyrics and pronunciation), guidance 5 preferred to 3.
    // 2026-12-16: 20 steps sound like 24 (16 and 12 change the lead's timbre for an instant), DiT 26.8 s instead of 32.1 s.
    active = 'acestep-v15-xl-merge-sft-turbo';
    await act(async () => { vi.advanceTimersByTime(2100); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(await generate(onGenerate)).toMatchObject({ ditModel: 'acestep-v15-xl-merge-sft-turbo', inferenceSteps: 20, guidanceScale: 5, shift: 1, useAdg: true });
    // XL Base+Turbo 30 %, 2026-11: 24 steps, guidance 3.
    active = 'acestep-v15-xl-merge-base-turbo30';
    await act(async () => { vi.advanceTimersByTime(2100); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(await generate(onGenerate)).toMatchObject({ ditModel: 'acestep-v15-xl-merge-base-turbo30', inferenceSteps: 24, guidanceScale: 3, shift: 1, useAdg: true });
  });
});
