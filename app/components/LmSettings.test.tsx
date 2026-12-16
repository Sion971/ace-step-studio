// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { LmSettings } from './LmSettings';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the language model selector', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const render = (extra: Partial<React.ComponentProps<typeof LmSettings>> = {}) =>
    act(() => root.render(
      <I18nProvider><LmSettings
        useOpenRouter={false} lmBackend="pt" onLmBackendChange={vi.fn()} lmModel="acestep-5Hz-lm-0.6B" onLmModelChange={vi.fn()} lmEditingRef={{ current: false }}
        modelSwitchStatus="" onApply={vi.fn()} thinking={false} onThinkingChange={vi.fn()} loraLoaded={false} activeLmModel="acestep-5Hz-lm-0.6B"
        t={(key) => key} tf={(_key, fallback) => fallback} {...extra}
      /></I18nProvider>,
    ));
  const options = () => [...container.querySelectorAll('option')].map((o) => [o.getAttribute('value'), o.textContent]).filter(([v]) => String(v).startsWith('acestep-5Hz-lm-'));

  it('says which models are not downloaded, and only those', () => {
    render({ lmOnDisk: ['acestep-5Hz-lm-0.6B'] });
    expect(options()).toEqual([
      ['acestep-5Hz-lm-0.6B', 'lmModel06B'],
      ['acestep-5Hz-lm-1.7B', 'lmModel17B — modelNotDownloaded'],
      ['acestep-5Hz-lm-4B', 'lmModel4B — modelNotDownloaded'],
    ]);
  });

  it('adds nothing while the server has not said what is on the disk', () => {
    render({ lmOnDisk: null });
    expect(options().map(([, text]) => text)).toEqual(['lmModel06B', 'lmModel17B', 'lmModel4B']);
    render({}); // the prop is optional
    expect(options().map(([, text]) => text)).toEqual(['lmModel06B', 'lmModel17B', 'lmModel4B']);
  });

  it('shows the last failure under the button, and nothing when there is none', () => {
    render({ applyError: 'Could not download LM 1.7B.' });
    expect(container.querySelector('[data-testid="lm-apply-error"]')!.textContent).toBe('Could not download LM 1.7B.');
    render({ applyError: null });
    expect(container.querySelector('[data-testid="lm-apply-error"]')).toBeNull();
  });

  it('does not show the failure when the remote provider is used instead (the local LM is not what runs)', () => {
    render({ applyError: 'x', useOpenRouter: true });
    expect(container.querySelector('[data-testid="lm-apply-error"]')).toBeNull();
  });
});

describe('the VAE selector', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const render = (extra: Partial<React.ComponentProps<typeof LmSettings>> = {}) =>
    act(() => root.render(
      <I18nProvider><LmSettings
        useOpenRouter={false} lmBackend="pt" onLmBackendChange={vi.fn()} lmModel="acestep-5Hz-lm-0.6B" onLmModelChange={vi.fn()} lmEditingRef={{ current: false }}
        modelSwitchStatus="" onApply={vi.fn()} thinking={false} onThinkingChange={vi.fn()} loraLoaded={false} activeLmModel="acestep-5Hz-lm-0.6B"
        vae="official" activeVae="official" onVaeChange={vi.fn()}
        t={(key) => key} tf={(_key, fallback) => fallback} {...extra}
      /></I18nProvider>,
    ));
  const select = () => container.querySelector<HTMLSelectElement>('[data-testid="vae-select"]');
  const applyButton = () => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Apply'));

  it('offers the official VAE and ScragVAE, and says which is chosen', () => {
    render({ vae: 'scragvae' });
    expect([...select()!.options].map((o) => [o.value, o.textContent])).toEqual([['official', 'vaeOfficial'], ['scragvae', 'vaeScrag']]);
    expect(select()!.value).toBe('scragvae');
  });

  it('hands the new choice on, as an edit the poll must not undo', () => {
    const onVaeChange = vi.fn();
    const lmEditingRef = { current: false };
    render({ onVaeChange, lmEditingRef });
    act(() => { select()!.value = 'scragvae'; select()!.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(onVaeChange).toHaveBeenCalledWith('scragvae');
    expect(lmEditingRef.current).toBe(true);
  });

  it('shows the failure of a VAE apply with OpenRouter on', () => {
    render({ useOpenRouter: true, vae: 'scragvae', applyError: 'Could not load VAE.' });
    expect(container.querySelector('[data-testid="lm-apply-error"]')!.textContent).toBe('Could not load VAE.');
  });

  it('stays there with OpenRouter, the button showing only once the VAE differs from the one in use', () => {
    render({ useOpenRouter: true });
    expect(select()).not.toBeNull();
    expect(applyButton()).toBeUndefined();
    render({ useOpenRouter: true, vae: 'scragvae' });
    expect(applyButton()).toBeDefined();
  });
});

// CreatePanel is too heavy to mount here: what it must pass on and call is read from its source.
describe('CreatePanel wiring', () => {
  const read = (file: string) => readFileSync(path.resolve(process.cwd(), 'components', file), 'utf-8');
  const source = read('CreatePanel.tsx');
  // The LM and the engine's poll live in their own hooks since 2026-12-03.
  const lmState = read('useLmState.ts');
  const engine = read('useEngineModel.ts');
  it('hands the disk state and the failure to the selector, and applies through the service', () => {
    // Through AdvancedSettings, which spreads the `lm` group onto LmSettings.
    expect(source).toMatch(/lm=\{\{[^}]*\blmOnDisk\b/);
    expect(source).toMatch(/lm=\{\{[^}]*applyError: lmApplyError/);
    expect(source).toContain('lm.applySettings({');
    expect(lmState).toContain('await applyLmSettings({');
    expect(source).toMatch(/lm=\{\{[^}]*\bvae, onVaeChange: setVae, activeVae\b/);
    // The VAE goes only when it changes: an LM apply before the first poll must not send the default and undo a kept ScragVAE.
    expect(lmState).toContain('vae: vae !== activeVae ? vae : undefined,');
    for (const text of [source, lmState]) expect(text).not.toContain("setModelSwitchStatus(data.error || 'Failed')"); // the old silent-ish handler
  });
  it('learns what is on the disk from the three places that read the models (the poll, the refresh, the end of an apply)', () => {
    expect(engine.match(/lmOnDiskFrom\(/g)!.length).toBe(2); // the poll, the refresh
    expect(lmState.match(/lmOnDiskFrom\(/g)!.length).toBe(1); // the end of an apply
  });
});
