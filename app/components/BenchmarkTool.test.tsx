// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { BenchmarkTool } from './BenchmarkTool';
import { en } from '../i18n/en';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const reference = {
  id: 'ref', fileName: 'acemusic-profile-x.json', importedAt: 1, finishedAt: 1797210897, label: 'ACE Music · 0.1.2 · MXFP8 · stream',
  card: { name: 'NVIDIA GeForce RTX 5060', totalMib: 7759 },
  songs: [{ id: '01', audioSeconds: 193, seconds: 117.3, firstAudioSeconds: 40.1, speed: 193 / 117.3, stages: { lmSeconds: 112.2, ditSeconds: 31.7, vaeSeconds: 14.8 } }],
  summary: { meanSeconds: 111, speed: 1.75, peakVramMib: 7326 }, suite: [],
};
const run = {
  id: '5', startedAt: 5, finishedAt: 9, status: 'complete', model: 'acestep-v15-xl-turbo-bf16', vae: 'official', card: null,
  lm: { model: 'acestep-5Hz-lm-0.6B', backend: 'pt' },
  settings: { inferenceSteps: 8, guidanceScale: 0, shift: 3, useAdg: false }, total: 1,
  songs: [{ id: '01', language: 'en', kind: 'vocal', status: 'ok', audioSeconds: 227, seconds: 50.3, speed: 227 / 50.3, peakVramMib: 7389, stages: { lmSeconds: 30.1, ditSeconds: 12.2, vaeSeconds: 3.4 } }],
  summary: { succeeded: 1, attempted: 1, meanSeconds: 50.3, meanSpeed: 227 / 50.3, audioSeconds: 227, peakVramMib: 7389 },
};

function stubFetch(state: Record<string, unknown>, extra: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const custom = extra(url, init);
    if (custom) return custom;
    if (url === '/api/benchmark') return new Response(JSON.stringify(state));
    if (url.startsWith('/api/benchmark/runs/')) return new Response(JSON.stringify({ run }));
    if (url === '/api/generate/model-status') return new Response(JSON.stringify({ connected: true, activeModel: 'acestep-v15-xl-turbo-bf16', activeVae: 'official', activeLmModel: 'acestep-5Hz-lm-1.7B', activeLmBackend: 'pt' }));
    if (url === '/api/generate/system-info') return new Response(JSON.stringify({ gpu: 'RTX 5060', vram_total: 7.6 }));
    return new Response('{}', { status: 404 });
  }));
  return calls;
}

describe('the benchmark tool', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

  const render = async () => {
    await act(async () => { root.render(<I18nProvider><BenchmarkTool token="tok" /></I18nProvider>); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const suite = [{ id: '01', language: 'en', kind: 'vocal', caption: 'country' }, { id: '10', language: null, kind: 'instrumental', caption: 'folk' }];

  it('shows the latest run next to the reference, with the gap in speed', async () => {
    stubFetch({ running: false, current: null, reference, runs: [{ id: '5', startedAt: 5, status: 'complete', model: run.model, vae: 'official', summary: run.summary }], suite });
    await render();
    const row = container.querySelector('[data-testid="bench-row-01"]')!;
    expect(row.textContent).toContain('50.3');   // Studio time
    expect(row.textContent).toContain('117.3');  // Flash time
    expect(row.textContent).toContain('+'); // faster: positive gap
    expect(container.textContent).toContain('ACE Music · 0.1.2 · MXFP8 · stream');
    // Flash streams: its first playable audio is shown too, in its own column (the Studio has none: it delivers whole songs).
    expect(row.querySelector('[data-testid="bench-first-audio"]')!.textContent).toBe('40.1 s');
    expect(container.querySelector('[data-testid="bench-first-audio-mean"]')!.textContent).toBe('40.1 s');
    expect(container.querySelector('[data-testid="bench-ref-first-audio"]')!.textContent).toContain('40.1 s');
  });

  it('lists the songs of the suite, all ticked, and sends the settings of the model in use', async () => {
    const calls = stubFetch({ running: false, current: null, reference: null, runs: [], suite }, (url) =>
      url === '/api/benchmark/run' ? new Response(JSON.stringify({ run: { ...run, status: 'running', songs: [] } })) : undefined);
    await render();
    const boxes = [...container.querySelectorAll<HTMLInputElement>('[data-testid^="bench-song-"]')];
    expect(boxes.map((b) => b.checked)).toEqual([true, true]);
    const runButton = container.querySelector<HTMLButtonElement>('[data-testid="bench-run"]')!;
    await act(async () => { runButton.click(); });
    const sent = calls.find((c) => c.url === '/api/benchmark/run')!;
    expect(JSON.parse(sent.init!.body as string)).toMatchObject({
      model: 'acestep-v15-xl-turbo-bf16', songIds: ['01', '10'], lm: { model: 'acestep-5Hz-lm-1.7B', backend: 'pt' },
      settings: { inferenceSteps: 8, guidanceScale: 0, shift: 3, useAdg: false, dcwEnabled: true, thinking: true, lmCfgScale: 2.2 },
    });
  });

  it('sends the steps and guidance the Create panel holds now, and shows them', async () => {
    const calls = stubFetch({ running: false, current: null, reference: null, runs: [], suite }, (url, init) => {
      if (url === '/api/generate/model-status') return new Response(JSON.stringify({ connected: true, activeModel: 'acestep-v15-xl-merge-sft-turbo', activeVae: 'official', activeLmModel: 'acestep-5Hz-lm-1.7B', activeLmBackend: 'pt' }));
      if (url === '/api/settings') {
        // The Create panel's saved settings belong to the signed-in user.
        expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer tok');
        return new Response(JSON.stringify({ inferenceSteps: 20, guidanceScale: 3, shift: 1, useAdg: true }));
      }
      if (url === '/api/benchmark/run') return new Response(JSON.stringify({ run: { ...run, status: 'running', songs: [] } }));
      return undefined;
    });
    await render();
    expect(container.textContent).toContain('20 steps · CFG 3 · shift 1');
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="bench-run"]')!.click(); });
    const sent = calls.find((c) => c.url === '/api/benchmark/run')!;
    expect(JSON.parse(sent.init!.body as string).settings).toMatchObject({ inferenceSteps: 20, guidanceScale: 3, shift: 1, useAdg: true });
  });

  it('says why an imported file was refused', async () => {
    stubFetch({ running: false, current: null, reference: null, runs: [], suite }, (url) =>
      url === '/api/benchmark/reference' ? new Response(JSON.stringify({ error: 'not a report', code: 'not_acemusic' }), { status: 400 }) : undefined);
    await render();
    const input = container.querySelector<HTMLInputElement>('[data-testid="bench-import"]')!;
    const file = new File(['{"hello":1}'], 'x.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 10)); });
    expect(container.querySelector('[data-testid="bench-import-error"]')).not.toBeNull();
  });

  it('ticks all the songs of a newly imported report, whose songs differ', async () => {
    const state: Record<string, unknown> = { running: false, current: null, reference: null, runs: [], suite };
    stubFetch(state, (url) => {
      if (url === '/api/benchmark/reference') {
        state.suite = [{ id: 'a1', language: 'en', kind: 'vocal', caption: 'x' }, { id: 'a2', language: 'fr', kind: 'vocal', caption: 'y' }];
        return new Response(JSON.stringify({ reference }));
      }
      return undefined;
    });
    await render();
    const input = container.querySelector<HTMLInputElement>('[data-testid="bench-import"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['{"a":1}'], 'r.json')] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 10)); });
    const boxes = [...container.querySelectorAll<HTMLInputElement>('[data-testid^="bench-song-"]')];
    expect(boxes.map((b) => [b.dataset.testid, b.checked])).toEqual([['bench-song-a1', true], ['bench-song-a2', true]]);
  });

  const underWay = { ...run, status: 'running', songs: [], total: 4, summary: undefined };
  it('says why a run was refused, in the language of the page when the reason is known', async () => {
    let refusal: object = { error: 'The engine is not reachable: start it', code: 'engine_down' };
    stubFetch({ running: false, current: null, reference, runs: [], suite }, (url) => (url === '/api/benchmark/run' ? new Response(JSON.stringify(refusal), { status: 409 }) : undefined));
    await render();
    const start = () => act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(en.benchRun))!.click(); });
    await start();
    expect(container.textContent).toContain(en.benchEngineDown);
    refusal = { error: 'Passes: 1 to 5' };
    await start();
    expect(container.textContent).toContain('Passes: 1 to 5');
  });

  it('offers one button to stop a run', async () => {
    const calls = stubFetch({ running: true, stopping: false, current: underWay, reference: null, runs: [], suite });
    await render();
    expect(container.querySelector('[data-testid="bench-stopping"]')).toBeNull();
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="bench-stop"]')!.click(); });
    expect(calls.filter((c) => c.url === '/api/benchmark/stop')).toHaveLength(1);
  });

  it('says that the run is stopping, with nothing left to press', async () => {
    stubFetch({ running: true, stopping: true, current: underWay, reference: null, runs: [], suite });
    await render();
    expect(container.querySelector('[data-testid="bench-stopping"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="bench-stop"]')).toBeNull();
  });

  it('cannot be run while the engine is not connected', async () => {
    stubFetch({ running: false, current: null, reference: null, runs: [], suite }, (url) =>
      url === '/api/generate/model-status' ? new Response(JSON.stringify({ connected: false, activeModel: 'acestep-v15-turbo' })) : undefined);
    await render();
    expect(container.querySelector<HTMLButtonElement>('[data-testid="bench-run"]')!.disabled).toBe(true);
  });

  it('shows where the time of each song goes: language model, diffusion, audio decoding, the rest', async () => {
    stubFetch({ running: false, current: null, reference, runs: [{ id: '5', startedAt: 5, status: 'complete', model: run.model, vae: 'official', summary: run.summary }], suite });
    await render();
    const stages = container.querySelector('[data-testid="bench-stages-01"]')!;
    expect(stages.textContent).toContain('30.1');
    expect(stages.textContent).toContain('12.2');
    expect(stages.textContent).toContain('3.4');
    expect(stages.textContent).toContain('4.6'); // the rest: 50.3 - 30.1 - 12.2 - 3.4
    // Flash's stages under it (they overlap: it streams)
    expect(container.querySelector('[data-testid="bench-stages-ref-01"]')!.textContent).toContain('112.2');
  });

  it('sends the number of passes chosen', async () => {
    const calls = stubFetch({ running: false, current: null, reference: null, runs: [], suite }, (url) =>
      url === '/api/benchmark/run' ? new Response(JSON.stringify({ run: { ...run, status: 'running', songs: [] } })) : undefined);
    await render();
    const select = container.querySelector<HTMLSelectElement>('[data-testid="bench-repeats"]')!;
    await act(async () => { select.value = '3'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="bench-run"]')!.click(); });
    expect(JSON.parse(calls.find((c) => c.url === '/api/benchmark/run')!.init!.body as string).repeats).toBe(3);
  });

  it('compares the card memory too, and colours the mean gap', async () => {
    stubFetch({ running: false, current: null, reference, runs: [{ id: '5', startedAt: 5, status: 'complete', model: run.model, vae: 'official', summary: run.summary }], suite });
    await render();
    expect(container.querySelector('[data-testid="bench-peak-mean-ref"]')!.textContent).toBe('7.15 GiB');
    expect(container.querySelector('[data-testid="bench-gap-mean"]')!.className).toContain('text-emerald-400');
  });

  it('says when some passes of a song failed, and how many passes the run made', async () => {
    const partial = {
      ...run, repeats: 3,
      songs: [{ ...run.songs[0], passes: [{ status: 'ok', seconds: 50.3 }, { status: 'failed', error: 'CUDA error' }, { status: 'failed', error: 'CUDA error' }] }],
    };
    stubFetch({ running: false, current: null, reference, runs: [{ id: '5', startedAt: 5, status: 'complete', model: run.model, vae: 'official', summary: run.summary }], suite },
      (url) => (url.startsWith('/api/benchmark/runs/') ? new Response(JSON.stringify({ run: partial })) : undefined));
    await render();
    const row = container.querySelector('[data-testid="bench-row-01"]')!;
    expect(row.querySelector('[data-testid="bench-passes-01"]')!.textContent).toBe('1/3');
    expect(row.querySelector('[data-testid="bench-passes-01"]')!.getAttribute('title')).toContain('CUDA error');
    expect(container.querySelector('[data-testid="bench-run-repeats"]')!.textContent).toContain('3');
  });

  it("draws Flash's overlapping stages to scale (they add up to more than its time)", async () => {
    stubFetch({ running: false, current: null, reference, runs: [{ id: '5', startedAt: 5, status: 'complete', model: run.model, vae: 'official', summary: run.summary }], suite });
    await render();
    const first = container.querySelector<HTMLElement>('[data-testid="bench-stages-ref-01"] [title]')!;
    expect(parseFloat(first.style.width)).toBeCloseTo((112.2 / (112.2 + 31.7 + 14.8)) * 100, 0);
  });

  it('names the language model of each run, in the history and the header', async () => {
    stubFetch({ running: false, current: null, reference, suite,
      runs: [{ id: '5', startedAt: 5, status: 'complete', model: run.model, vae: 'official', lm: run.lm, summary: run.summary },
        { id: '4', startedAt: 4, status: 'complete', model: run.model, vae: 'scragvae', lm: null, summary: run.summary }] });
    await render();
    expect(container.querySelector('[data-testid="bench-history-5"]')!.textContent).toContain('LM 0.6B');
    expect(container.querySelector('[data-testid="bench-history-4"]')!.textContent).toContain('ScragVAE');
    expect(container.querySelector('[data-testid="bench-history-4"]')!.textContent).not.toContain('LM');
    expect(container.querySelector('[data-testid="bench-latest-title"]')!.textContent).toContain('LM 0.6B');
    expect([...container.querySelectorAll('option')].some((o) => o.textContent?.includes('ScragVAE'))).toBe(true);
  });

  it('deletes a past run once confirmed, and shows the one before', async () => {
    const runs = [{ id: '5', startedAt: 5, status: 'complete', model: run.model, vae: 'official', summary: run.summary },
      { id: '4', startedAt: 4, status: 'running', model: run.model, vae: 'scragvae', summary: run.summary }];
    const state = { running: false, current: null, reference, suite, runs };
    const calls = stubFetch(state, (url, init) => {
      if (init?.method !== 'DELETE') return url === '/api/benchmark' ? new Response(JSON.stringify(state)) : undefined;
      state.runs = runs.slice(1);
      return new Response('{"ok":true}');
    });
    await render();
    const bin = (id: string) => container.querySelector<HTMLElement>(`[data-testid="bench-delete-${id}"]`);
    expect(bin('4')).toBeNull(); // under way
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    await act(async () => { bin('5')!.click(); });
    expect(calls.some((c) => c.init?.method === 'DELETE')).toBe(false);
    ask.mockReturnValue(true);
    await act(async () => { bin('5')!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(calls.filter((c) => c.init?.method === 'DELETE').map((c) => c.url)).toEqual(['/api/benchmark/runs/5']);
    expect(bin('5')).toBeNull();
    state.runs = [];
  });
});
