// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { Sidebar } from './Sidebar';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// The system panel of the sidebar. On an AMD or Intel card there are no live readings (nvidia-smi only): the panel showed
// "0.0/16" and a GPU load of 0 %, as if the card were idle. It now shows the card's memory and a dash for what is not read.
describe('sidebar system panel', () => {
  let container: HTMLDivElement;
  let root: Root;

  const mount = async (systemInfo: Record<string, unknown>) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(
      JSON.stringify(String(url).includes('system-info') ? systemInfo : { activeModel: 'acestep-v15-turbo', connected: true }),
      { status: 200, headers: { 'Content-Type': 'application/json' } })));
    await act(async () => {
      root.render(<I18nProvider><Sidebar currentView="create" onNavigate={() => {}} theme="dark" onToggleTheme={() => {}} /></I18nProvider>);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  };
  const row = (label: string) => [...container.querySelectorAll('div')].find((d) => d.firstElementChild?.textContent === label && d.children.length === 3);

  beforeEach(() => {
    localStorage.setItem('language', 'en');
    localStorage.removeItem('hide-system-widget');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('while the engine starts, says so: the Studio does not start the Gradio page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ connected: false }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    await act(async () => {
      root.render(<I18nProvider><Sidebar currentView="create" onNavigate={() => {}} theme="dark" onToggleTheme={() => {}} /></I18nProvider>);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(container.textContent).toContain('Engine starting...');
    expect(container.innerHTML).not.toMatch(/gradio/i);
  });

  it('an engine that stopped for good, or for a training, is not said to be starting', async () => {
    for (const [stopped, text] of [['failed', 'Engine stopped, see the terminal'], ['training', 'Engine paused for the training']]) {
      act(() => root.unmount());
      root = createRoot(container);
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ connected: false, stopped }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
      await act(async () => {
        root.render(<I18nProvider><Sidebar currentView="create" onNavigate={() => {}} theme="dark" onToggleTheme={() => {}} /></I18nProvider>);
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      expect(container.textContent).toContain(text);
      expect(container.textContent).not.toContain('Engine starting');
    }
  });

  it('an AMD card: its name and memory, no made-up use or load', async () => {
    await mount({ gpu: 'AMD Radeon RX 7800 XT', vram_total: 16, vram_used: 0, gpu_util: 0, gpu_temp: 0, gpu_backend: 'rocm', ram_total: 32, ram_used: 8, cpu_cores: 8, cpu_util: 5 });
    expect(container.textContent).toContain('AMD Radeon RX 7800 XT');
    expect(row('VRAM')?.lastElementChild?.textContent).toBe('—/16');
    expect(row('GPU')?.lastElementChild?.textContent).toBe('—');
  });

  it('NVIDIA: the live readings, as before', async () => {
    await mount({ gpu: 'NVIDIA GeForce RTX 5060', vram_total: 8, vram_used: 2.5, gpu_util: 40, gpu_temp: 55, gpu_backend: 'cuda', ram_total: 32, ram_used: 8, cpu_cores: 8, cpu_util: 5 });
    expect(row('VRAM')?.lastElementChild?.textContent).toBe('2.5/8');
    expect(row('GPU')?.lastElementChild?.textContent).toBe('40%');
  });
});
