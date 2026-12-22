// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: true, token: 'tok', user: { id: 'u1', username: 'me' } }),
}));

import { CreatePanel } from './CreatePanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const LYRICS = Array.from({ length: 40 }, (_, i) => `Je marche dans la nuit claire numéro ${i}`).join('\n');

// Measured on the user's library (22 Dec 2026): under the length estimated from the lyrics, 13 endings of 29 were not sung.
describe('A length too short for the lyrics', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const open = async (duration: number) => {
    localStorage.setItem('ace-lyrics', LYRICS);
    // The settings of the last session, as the server gives them back.
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes('settings') ? { duration } : {}),
      { status: 200, headers: { 'Content-Type': 'application/json' } })));
    await act(async () => {
      root.render(<I18nProvider><CreatePanel onGenerate={() => {}} isGenerating={false} /></I18nProvider>);
    });
    await act(async () => { await Promise.resolve(); });
  };
  const hint = () => container.querySelector('[data-testid="lyrics-need-room"]');

  it('is told, and one click gives the lyrics their room', async () => {
    await open(90);
    expect(hint()).not.toBeNull();
    await act(async () => { hint()!.querySelector('button')!.click(); });
    expect(hint()).toBeNull();
  });

  it('says nothing on auto', async () => {
    await open(-1);
    expect(hint()).toBeNull();
  });
});
