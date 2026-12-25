// @vitest-environment happy-dom
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, useI18n } from '../context/I18nContext';
import { loadLanguage } from '../i18n/translations';
import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import { ToolsPanel } from './ToolsPanel';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ token: 'tok' }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let choose: (l: 'fr') => void = () => {};

const Probe = () => { choose = useI18n().setLanguage; return null; };

beforeEach(() => {
  localStorage.setItem('language', 'en');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/tools/models') return json({ models: [{ name: 'turbo', path: '/m/turbo', sizeMb: 1, safetensorCount: 1, isBf16: false }], checkpointsDir: '/m' });
    if (url.endsWith('/status')) return json({ status: 'running' });
    return json({});
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('a tool stopped after a language change', () => {
  // Break: drop t from handleStop's dependencies in BF16Tool (it keeps the language of the first render).
  it('says it was cancelled in the language chosen since', async () => {
    await act(async () => { root.render(<I18nProvider><Probe /><ToolsPanel songs={[]} tracks={[]} onImported={() => {}} /></I18nProvider>); });
    await act(async () => { container.querySelectorAll<HTMLButtonElement>('[data-testid=\"tools-nav\"] button')[1].click(); }); // the BF16 tool
    const select = container.querySelector('select')!;
    await act(async () => {
      select.value = 'turbo';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
    await act(async () => { button('Start Conversion').click(); });
    await act(async () => { choose('fr'); await loadLanguage('fr'); });
    await act(async () => { button(fr.bf16Stop).click(); });
    expect(container.textContent).toContain(fr.toolCancelled);
  });
});

describe('the merge tool', () => {
  // Break: drop method from handleStart's dependencies in MergeTool.
  it('merges with the method chosen last, even after both models', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (url === '/api/tools/models') return json({ models: [
        { name: 'a', path: '/m/a', sizeMb: 1, safetensorCount: 1, isBf16: true },
        { name: 'b', path: '/m/b', sizeMb: 1, safetensorCount: 1, isBf16: true },
      ], checkpointsDir: '/m' });
      return json({});
    });
    await act(async () => { root.render(<I18nProvider><ToolsPanel songs={[]} tracks={[]} onImported={() => {}} /></I18nProvider>); });
    await act(async () => { container.querySelectorAll<HTMLButtonElement>('[data-testid=\"tools-nav\"] button')[1].click(); }); // the BF16 tool
    const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
    await act(async () => { button(en.mergeTitle).click(); });
    const pick = async (el: HTMLSelectElement, value: string) => {
      await act(async () => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });
    };
    const selects = () => [...container.querySelectorAll('select')];
    await pick(selects()[0], 'a');
    await pick(selects()[1], 'b');
    await pick(selects()[2], 'add_difference');
    await act(async () => { button(en.mergeStart).click(); });
    const start = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(c => c[0] === '/api/tools/merge/start')!;
    expect(JSON.parse(start[1].body).method).toBe('add_difference');
  });
});

describe('the progress of a tool', () => {
  // A status request slower than the 500 ms between polls: the next one could come back first with "done" and stop the
  // polling, then the slow one arrived with "running" and the tool stayed "running" for good.
  it('a slow "running" answer does not come back over a "done" one', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const answers: Array<(r: Response) => void> = [];
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url === '/api/tools/models') return Promise.resolve(json({ models: [{ name: 'turbo', path: '/m/turbo', sizeMb: 1, safetensorCount: 1, isBf16: false }], checkpointsDir: '/m' }));
      if (url.endsWith('/status')) return new Promise<Response>((resolve) => answers.push(resolve));
      return Promise.resolve(json({}));
    });
    await act(async () => { root.render(<I18nProvider><ToolsPanel songs={[]} tracks={[]} onImported={() => {}} /></I18nProvider>); });
    await act(async () => { container.querySelectorAll<HTMLButtonElement>('[data-testid=\"tools-nav\"] button')[1].click(); }); // the BF16 tool
    const select = container.querySelector('select')!;
    await act(async () => { select.value = 'turbo'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
    await act(async () => { button('Start Conversion').click(); });
    await act(async () => { vi.advanceTimersByTime(510); });   // first status request: slow
    await act(async () => { vi.advanceTimersByTime(510); });   // the next poll
    if (answers.length === 2) await act(async () => { answers[1](json({ status: 'done', events: [] })); }); // overtakes it
    await act(async () => { answers[0](json({ status: 'running', events: [] })); }); // the slow one, late
    await act(async () => { vi.advanceTimersByTime(510); });
    await act(async () => { answers[answers.length - 1](json({ status: 'done', events: [] })); });
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).toContain(en.bf16Done);
    vi.useRealTimers();
  });
});
