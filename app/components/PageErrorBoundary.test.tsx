// A page loaded on demand that cannot load (the server restarting, a file of an old build still missing after the
// automatic reload) used to unmount the whole interface: a blank screen. The page area now says so and offers to reload,
// and the rest of the interface (menu, player) stays.
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { Suspense, lazy } from 'react';
import { act } from 'react';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRoot } from 'react-dom/client';
import { PageErrorBoundary } from './PageErrorBoundary';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const here = path.dirname(fileURLToPath(import.meta.url));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

const render = async (ui: React.ReactElement) => {
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => { root.render(<I18nProvider>{ui}</I18nProvider>); });
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  return { container, root };
};

describe('PageErrorBoundary', () => {
  it('a page that cannot load shows a message and a reload button; what is outside stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('language', 'en');
    const Broken = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    const { container, root } = await render(
      <div>
        <nav>Menu</nav>
        <PageErrorBoundary resetKey="library">
          <Suspense fallback={null}><Broken /></Suspense>
        </PageErrorBoundary>
      </div>,
    );
    expect(container.textContent).toContain('Menu');
    expect(container.textContent).toContain(en.pageLoadFailedTitle);
    const button = Array.from(container.querySelectorAll('button')).find(b => b.textContent === en.reloadPage)!;
    await act(async () => { button.click(); });
    expect(reload).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });

  it('going to another page clears the message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('language', 'en');
    const Broken = lazy(() => Promise.reject(new Error('no')));
    const { container, root } = await render(<PageErrorBoundary resetKey="library"><Suspense fallback={null}><Broken /></Suspense></PageErrorBoundary>);
    expect(container.textContent).toContain(en.pageLoadFailedTitle);
    await act(async () => { root.render(<I18nProvider><PageErrorBoundary resetKey="search"><p>Search page</p></PageErrorBoundary></I18nProvider>); });
    expect(container.textContent).toBe('Search page');
    act(() => root.unmount());
  });

  it('says what failed in its own words where it is not a page (the MIDI piano roll in the stem window)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('language', 'en');
    const Broken = lazy(() => Promise.reject(new Error('no')));
    const { container, root } = await render(
      <PageErrorBoundary resetKey="vocals" titleKey="pianoRollLoadFailedTitle" bodyKey="pianoRollLoadFailedBody">
        <Suspense fallback={null}><Broken /></Suspense>
      </PageErrorBoundary>,
    );
    expect(container.textContent).toContain(en.pianoRollLoadFailedTitle);
    expect(container.textContent).toContain(en.pianoRollLoadFailedBody);
    expect(container.textContent).not.toContain(en.pageLoadFailedTitle);
    act(() => root.unmount());
  });

  it('the stem window gives the piano roll its own words', () => {
    const src = readFileSync(path.join(here, 'StemSeparationModal.tsx'), 'utf8');
    expect(src).toMatch(/<PageErrorBoundary[^>]*titleKey="pianoRollLoadFailedTitle"[^>]*bodyKey="pianoRollLoadFailedBody"/);
  });

  it('App puts each of its two page areas inside one', () => {
    const app = readFileSync(path.join(here, '..', 'App.tsx'), 'utf8');
    const boundaries = app.match(/<PageErrorBoundary[^>]*>\s*<Suspense/g) || [];
    expect(boundaries).toHaveLength(2);
  });
});
