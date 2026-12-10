// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { GenerationStatusPanel } from './GenerationStatusPanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// "Copy details" of a failed AI-assist run: the try around the copy did not catch a refused copy (it comes later, as a
// rejected promise), which was left unhandled.
describe('AI-assist error panel, copying the details', () => {
  let container: HTMLDivElement;
  let root: Root;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  beforeEach(() => {
    unhandled.length = 0;
    localStorage.setItem('language', 'en');
    process.on('unhandledRejection', onUnhandled);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('a refused copy leaves no unhandled error', async () => {
    // A plain function: vi.fn watches the promises it returns, which marks a rejection as handled.
    let called = 0;
    const writeText = () => { called++; return Promise.reject(new Error('denied')); };
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await act(async () => {
      root.render(<I18nProvider><GenerationStatusPanel state={{ kind: 'error', message: 'boom', code: 'UNKNOWN', finishedAt: 0 }} onCancel={() => {}} onRetry={() => {}} onDismiss={() => {}} /></I18nProvider>);
    });
    const copy = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Copy'));
    expect(copy).toBeDefined();
    await act(async () => { copy!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(called).toBe(1);
    expect(unhandled).toEqual([]);
  });
});
