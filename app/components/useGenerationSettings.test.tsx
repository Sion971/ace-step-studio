// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { useGenerationSettings } from './useGenerationSettings';
import { DEFAULT_GENERATION_SETTINGS } from '../utils/generationSettings';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
  const seen: ReturnType<typeof useGenerationSettings>[] = [];
  function Probe() { seen.push(useGenerationSettings()); return null; }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  return { seen, last: () => seen[seen.length - 1], unmount: () => act(() => root.unmount()) };
}

describe('useGenerationSettings', () => {
  it('starts from the defaults and sets one setting like a useState setter, value or updater', () => {
    const h = mount();
    expect(h.last().settings).toEqual(DEFAULT_GENERATION_SETTINGS);
    act(() => h.last().setters.setBpm(120));
    act(() => h.last().setters.setGuidanceScale((prev) => prev - 2));
    expect(h.last().settings.bpm).toBe(120);
    expect(h.last().settings.guidanceScale).toBe(DEFAULT_GENERATION_SETTINGS.guidanceScale - 2);
    expect(h.last().settings.shift).toBe(DEFAULT_GENERATION_SETTINGS.shift);
    h.unmount();
  });

  it('keeps the same setters across renders, so effects that depend on one do not re-run', () => {
    const h = mount();
    const first = h.last().setters;
    act(() => first.setDcwMode('low'));
    expect(h.seen.length).toBeGreaterThan(1);
    expect(h.last().setters).toBe(first);
    h.unmount();
  });

  it('does not re-render for a value that did not change', () => {
    const h = mount();
    const renders = h.seen.length;
    act(() => h.last().setters.setSamplerMode(DEFAULT_GENERATION_SETTINGS.samplerMode));
    expect(h.seen.length).toBe(renders);
    h.unmount();
  });

  it('applies several settings in one update', () => {
    const h = mount();
    const renders = h.seen.length;
    act(() => h.last().apply({ samplerMode: 'heun', dcwEnabled: false, bpm: 90 }));
    expect(h.seen.length).toBe(renders + 1);
    expect(h.last().settings).toMatchObject({ samplerMode: 'heun', dcwEnabled: false, bpm: 90 });
    h.unmount();
  });
});
