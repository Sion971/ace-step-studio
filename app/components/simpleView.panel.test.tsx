// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import { llmStorage } from '../services/llm/storage';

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
});
