// @vitest-environment happy-dom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, useI18n } from '../context/I18nContext';
import { LoraPanel } from './LoraPanel';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('LoraPanel after a change of tab', () => {
  let container: HTMLDivElement;
  let root: Root;
  let status: Record<string, unknown>;
  let loadStatus: number;
  let loadCalls: number;
  let scaleStatus: number;
  let posted: Array<[string, unknown]>;
  let deleted: string[];
  let deleteAnswer: Response | null;
  let hub: object[];
  let list: string[];

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    loadCalls = 0;
    posted = []; deleted = []; deleteAnswer = null; hub = []; list = ['rap', 'other'];
    loadStatus = 200;
    scaleStatus = 200;
    status = { loaded: true, active: true, scale: 0.7, path: './lora_output/rap', small_gpu: true };
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST') posted.push([String(input), init.body ? JSON.parse(String(init.body)) : null]);
      const path = String(input).split('?')[0];
      if (init?.method === 'DELETE') {
        if (deleteAnswer) return deleteAnswer;
        deleted.push(path); list = list.filter((n) => !path.endsWith(`/${n}`));
        return Response.json({ trashed: true });
      }
      if (path === '/api/lora/load') {
        loadCalls += 1;
        return loadStatus === 200
          ? new Response(JSON.stringify({ message: 'ok', loaded: true }), { status: 200 })
          : new Response(JSON.stringify({ error: 'Adapter name already in use: rap. Use a different name or remove it first.' }), { status: loadStatus });
      }
      if (path === '/api/lora/scale') return new Response('{}', { status: scaleStatus });
      const bodies: Record<string, unknown> = {
        '/api/lora/available': { loras: list.map((name) => ({ name, path: `./lora_output/${name}` })) },
        '/api/lora/quantization-status': { quantization_enabled: false },
        '/api/lora/unload': { message: 'ok' },
        '/api/lora/status': status,
        '/api/lora-hub/installed': { installed: hub },
      };
      return path in bodies ? new Response(JSON.stringify(bodies[path]), { status: 200 }) : new Response('{}', { status: 404 });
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

  const settle = async (ms = 0) => {
    for (let waited = 0; waited <= ms; waited += 4) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 4)); });
  };
  const button = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;

  // The Create page is mounted fresh, as after a visit to another tab: its own state says "not loaded".
  async function mountFresh(isGenerating = false) {
    const Page: React.FC = () => {
      const { t } = useI18n();
      const [loaded, setLoaded] = useState(false);
      return <LoraPanel token="tok" t={t as unknown as (k: string) => string} selectedModel="acestep-v15-xl-turbo-bf16" loraLoaded={loaded} onLoadedChange={setLoaded} isGenerating={isGenerating} />;
    };
    await act(async () => { root.render(<I18nProvider><Page /></I18nProvider>); });
    await act(async () => { button('LoRA')?.click(); });
    await settle(20);
  }

  it('shows the LoRA the engine still holds as loaded, with its path and scale', async () => {
    await mountFresh();
    expect(button('Unload')).toBeDefined();
    expect(button('Load')).toBeUndefined();
    expect((document.body.querySelector('select') as HTMLSelectElement).value).toBe('./lora_output/rap');
    expect((document.body.querySelector('input[type="range"]') as HTMLInputElement).value).toBe('0.7');
  });

  it('no longer shows it once the engine came back without it', async () => {
    let setUp: (up: boolean) => void = () => {};
    const Page: React.FC = () => {
      const { t } = useI18n();
      const [loaded, setLoaded] = useState(false);
      const [isUp, set] = useState(true);
      setUp = set;
      return <LoraPanel token="tok" t={t as unknown as (k: string) => string} selectedModel="m" loraLoaded={loaded} onLoadedChange={setLoaded} isEngineUp={isUp} />;
    };
    await act(async () => { root.render(<I18nProvider><Page /></I18nProvider>); });
    await act(async () => { button('LoRA')?.click(); });
    await settle(20);
    for (const stillThere of [true, false]) { // a pause of the engine, then a crash
      await act(async () => { setUp(false); });
      status = { ...status, loaded: stillThere };
      await act(async () => { setUp(true); });
      await settle(20);
      expect(button('Unload') !== undefined).toBe(stillThere);
    }
  });

  it('loads with the strength shown', async () => {
    await mountFresh(); // 0.7
    status = { ...status, loaded: false };
    await act(async () => { button('Unload')?.click(); });
    await settle(20);
    await act(async () => { button('Load')?.click(); });
    await settle(20);
    expect(posted.find(([url]) => url === '/api/lora/load')?.[1]).toEqual({ lora_path: './lora_output/rap', scale: 0.7 });
  });

  const strength = async (...values: string[]) => {
    const slider = document.body.querySelector('input[type="range"]') as HTMLInputElement;
    for (const value of values) await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, value);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    });
    return slider;
  };
  const strengths = () => posted.filter(([url]) => url === '/api/lora/scale').map(([, body]) => (body as { scale: number }).scale);

  it('sends the strength where the slider stops, not each step on the way', async () => {
    await mountFresh();
    const slider = await strength('0.6', '0.5', '0.4');
    expect(slider.value).toBe('0.4');
    await settle(250);
    expect(strengths()).toEqual([0.4]);
  });

  it('sends it at once when the panel goes away, and never after an unload', async () => {
    await mountFresh();
    await strength('0.3');
    await act(async () => { button('Unload')?.click(); });
    await settle(250);
    expect(strengths()).toEqual([]);
    status = { ...status };
    await act(async () => { root.render(null); });
    await mountFresh();
    await strength('0.2');
    await act(async () => { root.render(null); });
    expect(strengths()).toEqual([0.2]);
  });

  it('shows the strength in use when the new one is refused', async () => {
    await mountFresh();
    scaleStatus = 409; // a song has just started
    const slider = await strength('0.1');
    await settle(250);
    expect(slider.value).toBe('0.7');
  });

  it('neither loads nor unloads while a song is being made', async () => {
    await mountFresh(true);
    expect(button('Unload')?.disabled).toBe(true);
    expect(button('Unload')?.title).toMatch(/song/);
    expect((document.body.querySelector('input[type="checkbox"]') as HTMLInputElement).disabled).toBe(true);
  });

  it('keeps showing "not loaded" when the engine holds nothing', async () => {
    status = { loaded: false, active: false, scale: 1, path: '', small_gpu: true };
    await mountFresh();
    expect(button('Load')).toBeDefined();
    expect(button('Unload')).toBeUndefined();
  });

  it('takes "Adapter name already in use" for what it says: the LoRA is loaded, no error is shown', async () => {
    status = { loaded: false, active: false, scale: 1, path: '', small_gpu: true }; // the interface was not told
    await mountFresh();
    loadStatus = 422;
    await act(async () => { button('Load')?.click(); });
    await settle(20);
    expect(loadCalls).toBe(1);
    expect(document.body.textContent).not.toContain('already in use');
    expect(button('Unload')).toBeDefined();
  });

  describe('deleting a LoRA', () => {
    const bin = () => document.body.querySelector<HTMLButtonElement>('[data-testid="lora-delete"]')!;
    const press = async (b: HTMLButtonElement) => { await act(async () => { b.click(); }); await settle(20); };
    const chosen = () => (document.body.querySelector('select') as HTMLSelectElement).value;
    const confirm = () => [...document.body.querySelectorAll('button')].filter((b) => b.textContent === 'Delete').pop()!;
    beforeEach(() => { status = { ...status, loaded: false }; });

    it('waits for the yes, then the next one of the list is chosen; without any, nothing can be loaded', async () => {
      await mountFresh();
      await press(bin());
      expect(document.body.textContent).toContain('Library > Bin');
      expect(deleted).toEqual([]);
      const first = chosen();
      await press(confirm());
      expect(deleted).toEqual([`/api/lora/available/${first.split('/').pop()}`]);
      expect(chosen()).not.toBe(first);
      await press(bin()); await press(confirm());
      expect(bin().disabled).toBe(true);
      expect(button('Load')!.disabled).toBe(true);
    });

    it('says that one of the catalog downloads again', async () => {
      hub = [{ name: 'rap', path: './lora_output/rap', repo: 'a/rap', baseModel: [], recommended: {} }];
      list = ['rap'];
      await mountFresh();
      await press(bin());
      expect(document.body.textContent).toContain('catalog');
      expect(document.body.textContent).not.toContain('Library > Bin');
    });

    it('says why one is not deleted', async () => {
      await mountFresh();
      deleteAnswer = Response.json({ error: 'x', code: 'lora_loaded' }, { status: 409 });
      await press(bin()); await press(confirm());
      expect(document.body.textContent).toContain('Unload it first');
    });
  });
});
