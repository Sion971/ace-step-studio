// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ token: 'tok' }) }));
vi.mock('./BenchmarkTool', () => ({ BenchmarkTool: () => <div data-testid="benchmark-tool" /> }));
const { ToolsPanel } = await import('./ToolsPanel');

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the Tools tab', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

  it('lists its tools in a column, the sheet music first and the benchmark last, and opens it', async () => {
    await act(async () => { root.render(<I18nProvider><ToolsPanel songs={[]} tracks={[]} onImported={() => {}} /></I18nProvider>); });
    const nav = container.querySelector('nav[data-testid="tools-nav"]')!;
    expect(nav.className).toContain('flex-col');
    const buttons = [...nav.querySelectorAll('button')];
    expect(buttons).toHaveLength(5);
    expect(container.querySelector('[data-testid="score-tool"]')).not.toBeNull();
    await act(async () => { buttons[4].click(); });
    expect(container.querySelector('[data-testid="benchmark-tool"]')).not.toBeNull();
  });
});
