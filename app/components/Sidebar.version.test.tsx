// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { version } from '../package.json';
import { Sidebar } from './Sidebar';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// The version was only in Settings, at the bottom. It is now under the Studio's name, on every page.
describe('version in the sidebar', () => {
  let container: HTMLDivElement;
  let root: Root;

  const mount = async (isOpen: boolean) => {
    await act(async () => {
      root.render(<I18nProvider><Sidebar currentView="create" onNavigate={() => {}} theme="dark" onToggleTheme={() => {}} isOpen={isOpen} /></I18nProvider>);
    });
  };

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('is written next to the name when the sidebar is open', async () => {
    await mount(true);
    expect(container.textContent).toContain(`ACE-Step Studiov${version}`);
  });

  it('is under the logo when the sidebar is folded', async () => {
    await mount(false);
    expect(container.textContent).toContain(`v${version}`);
    expect(container.textContent).not.toContain('ACE-Step Studio');
  });
});
