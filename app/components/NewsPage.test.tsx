// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { NewsPage } from './NewsPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

it('a changelog that cannot be read is said in the language of the page', async () => {
  localStorage.setItem('language', 'en');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => { root.render(<I18nProvider><NewsPage /></I18nProvider>); });
  await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Changelog')!.click(); });
  expect(container.textContent).toContain('The changelog could not be read.');
  act(() => root.unmount());
});
