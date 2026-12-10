// @vitest-environment happy-dom
// The windows opened on demand (settings, video, sharing, stems, loudness, audio library, analysis, LoRA catalogue, cover)
// load when first opened, so the first screen does not wait for them. These checks keep it so: a window imported again
// directly by a file of the first screen would put it back in the first file, and a loader with a misspelt export would
// only fail when the window is opened.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { MODAL_LOADERS, ModalSlot, useOpenedOnce } from './lazyModals';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const here = path.dirname(fileURLToPath(import.meta.url));
const MODALS = ['VideoGeneratorModal', 'CoverRegenModal', 'SettingsModal', 'AudioLibraryModal', 'AudioAnalysisDialog',
  'StemSeparationModal', 'LoudnessNormalizationModal', 'ShareModal', 'LoraCatalogModal'];

describe('windows loaded when first opened', () => {
  it('each loader gives the window component', async () => {
    expect(Object.keys(MODAL_LOADERS).sort()).toEqual([...MODALS].sort());
    for (const name of MODALS) {
      const mod = await MODAL_LOADERS[name as keyof typeof MODAL_LOADERS]();
      expect(typeof mod.default, name).toBe('function');
    }
  }, 60_000);

  it('no file imports one of them directly (only lazyModals does)', () => {
    const files = [path.join(here, '..', 'App.tsx'), ...readdirSync(here).filter(f => f.endsWith('.tsx') && !f.includes('.test.')).map(f => path.join(here, f))];
    const offenders: string[] = [];
    for (const file of files) {
      if (file.endsWith('lazyModals.tsx')) continue;
      const src = readFileSync(file, 'utf8');
      for (const name of MODALS) {
        if (new RegExp(`^import (?!type )[^;]*from '(\\./|\\./components/)${name}';`, 'm').test(src)) offenders.push(`${path.basename(file)} → ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('useOpenedOnce: a window that keeps its settings is mounted at its first opening, then stays', () => {
  it('is false until the window is first opened, then stays true when it closes', async () => {
    const seen: boolean[] = [];
    const Probe = ({ open }: { open: boolean }) => { seen.push(useOpenedOnce(open)); return null; };
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Probe open={false} />); });
    await act(async () => { root.render(<Probe open={true} />); });
    await act(async () => { root.render(<Probe open={false} />); });
    expect(seen[0]).toBe(false);
    expect(seen.at(-1)).toBe(true);
    act(() => root.unmount());
  });
});

describe('ModalSlot', () => {
  it('shows the window once loaded, and nothing (no crash of the page) when its file cannot load', async () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    const Ok = React.lazy(async () => ({ default: () => <p>window</p> }));
    const Broken = React.lazy(async () => { throw new TypeError('Failed to fetch'); });
    await act(async () => { root.render(<div><ModalSlot><Ok /></ModalSlot><ModalSlot><Broken /></ModalSlot><span>page</span></div>); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(host.textContent).toBe('windowpage');
    act(() => root.unmount());
  });
});
