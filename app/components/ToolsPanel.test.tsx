// @vitest-environment happy-dom
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, useI18n } from '../context/I18nContext';
import { loadLanguage } from '../i18n/translations';
import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import { isTurboModel } from '../shared/models';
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
    if (url.endsWith('/status')) return json({ status: 'idle' });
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

describe('a tool the server did not stop', () => {
  it('goes on being shown as running: it still is', async () => {
    let answer = 500;
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (url === '/api/tools/models') return json({ models: [], checkpointsDir: '/m' });
      if (url === '/api/tools/bf16/status') return json({ status: 'running', events: [] });
      if (url === '/api/tools/bf16/stop') return new Response('{}', { status: answer });
      return json({ status: 'idle' });
    });
    await act(async () => { root.render(<I18nProvider><ToolsPanel songs={[]} tracks={[]} onImported={() => {}} /></I18nProvider>); });
    await act(async () => { container.querySelectorAll<HTMLButtonElement>('[data-testid=\"tools-nav\"] button')[1].click(); });
    const stop = () => [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === en.bf16Stop);
    await act(async () => { stop()!.click(); });
    expect(container.textContent).not.toContain(en.toolCancelled);
    expect(stop()).toBeDefined();
    answer = 200;
    await act(async () => { stop()!.click(); });
    expect(container.textContent).toContain(en.toolCancelled);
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
    const sent = JSON.parse(start[1].body);
    expect(sent.method).toBe('add_difference');
    // Named as a merge: "sft-x-turbo" was taken for a Turbo, and run without CFG.
    expect(isTurboModel('acestep-v15-xl-sft-merge-xl-turbo-a0.50')).toBe(false);
    expect(sent.outputDir).toBe('/m/a-merge-b-a0.50');
  });
});

describe('the progress of a tool', () => {
  it('does not say it started when it was refused', async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (url === '/api/tools/models') return json({ models: [{ name: 'turbo', path: '/m/turbo', sizeMb: 1, safetensorCount: 1, isBf16: false }], checkpointsDir: '/m' });
      if (url.endsWith('/start')) return new Response(JSON.stringify({ code: 'disk_full', neededBytes: 10 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }), { status: 507 });
      return json({ status: 'idle' });
    });
    await act(async () => { root.render(<I18nProvider><ToolsPanel songs={[]} tracks={[]} onImported={() => {}} /></I18nProvider>); });
    await act(async () => { container.querySelectorAll<HTMLButtonElement>('[data-testid="tools-nav"] button')[1].click(); });
    const select = container.querySelector('select')!;
    await act(async () => { select.value = 'turbo'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Start Conversion')!.click(); });
    expect(container.textContent).toContain('10.0 GB needed, 3.0 GB free');
    expect(container.textContent).not.toContain(en.toolStarted);
  });

  it('is found again when the tab is opened later, its log written once', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let status = 'running';
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) => {
      if (url === '/api/tools/models') return json({ models: [], checkpointsDir: '/m' });
      if (url === '/api/tools/bf16/status') return json({ status, elapsed: 4000, events: [{ event: 'status', message: 'Copying the files' }] });
      return json({});
    });
    await act(async () => { root.render(<I18nProvider><ToolsPanel songs={[]} tracks={[]} onImported={() => {}} /></I18nProvider>); });
    await act(async () => { container.querySelectorAll<HTMLButtonElement>('[data-testid="tools-nav"] button')[1].click(); });
    expect(container.textContent).toContain(en.bf16Running);
    for (let i = 0; i < 3; i++) await act(async () => { vi.advanceTimersByTime(510); });
    expect(container.textContent!.split('Copying the files')).toHaveLength(2);
    status = 'done';
    await act(async () => { vi.advanceTimersByTime(510); });
    expect(container.textContent).toContain(en.bf16Done);
    vi.useRealTimers();
  });

  // A status request slower than the 500 ms between polls: the next one could come back first with "done" and stop the
  // polling, then the slow one arrived with "running" and the tool stayed "running" for good.
  it('a slow "running" answer does not come back over a "done" one', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const answers: Array<(r: Response) => void> = [];
    let started = false;
    (fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url === '/api/tools/models') return Promise.resolve(json({ models: [{ name: 'turbo', path: '/m/turbo', sizeMb: 1, safetensorCount: 1, isBf16: false }], checkpointsDir: '/m' }));
      if (url.endsWith('/status')) return started ? new Promise<Response>((resolve) => answers.push(resolve)) : Promise.resolve(json({ status: 'idle' }));
      if (url.endsWith('/start')) started = true;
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
