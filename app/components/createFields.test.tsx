// @vitest-environment happy-dom
// The pieces taken out of CreatePanel in step 5 of its slimming: the two AI buttons, the Lyrics and Style fields,
// and the Advanced settings. Each is mounted alone; the panel tests (simpleView, reuseSettings…) cover the wiring.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiFieldButtons, type AiFieldButtonsProps } from './AiFieldButtons';
import { LyricsField } from './LyricsField';
import { StyleField } from './StyleField';
import { AdvancedSettings } from './AdvancedSettings';
import { DEFAULT_GENERATION_SETTINGS } from '../utils/generationSettings';

// Both read the i18n context or the server; a stub is enough to check what the fields do around them.
vi.mock('./SavedStylesButtons', () => ({ SavedStylesButtons: () => <span data-testid="saved-styles" /> }));
vi.mock('./UseOpenRouterToggle', () => ({ UseOpenRouterToggle: () => <span data-testid="or-toggle" /> }));
vi.mock('./UseAiCoverToggle', () => ({ UseAiCoverToggle: () => <span data-testid="ai-cover" /> }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const t = (k: string) => k;
const tf = (_k: string, f: string) => f;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  localStorage.clear();
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const render = (node: React.ReactNode) => act(() => root.render(<>{node}</>));
const click = (b: Element) => act(() => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const byTitle = (title: string) => el.querySelector(`button[title="${title}"]`) as HTMLButtonElement;
const type = (area: HTMLTextAreaElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
});

const ai = (over: Partial<AiFieldButtonsProps> = {}): AiFieldButtonsProps => ({
  useOpenRouter: false, orRunning: false, generating: false, formatting: false, canGenerate: true, canFormat: true,
  onGenerate: vi.fn(), onFormat: vi.fn(), onCancel: vi.fn(), generateTitle: 'gen', formatTitle: 'fmt', ...over,
});

describe('AiFieldButtons', () => {
  it('runs Generate and Format', () => {
    const p = ai();
    render(<AiFieldButtons {...p} />);
    click(byTitle('gen'));
    click(byTitle('fmt'));
    expect(p.onGenerate).toHaveBeenCalledOnce();
    expect(p.onFormat).toHaveBeenCalledOnce();
  });

  it('needs text: Generate the style, Format the field', () => {
    render(<AiFieldButtons {...ai({ canGenerate: false, canFormat: false })} />);
    expect(byTitle('gen').disabled).toBe(true);
    expect(byTitle('fmt').disabled).toBe(true);
  });

  it('with the local model, a running button spins and the other waits', () => {
    render(<AiFieldButtons {...ai({ generating: true })} />);
    expect(byTitle('gen').disabled).toBe(true);
    expect(byTitle('fmt').disabled).toBe(true);
    expect(byTitle('gen').querySelector('.animate-spin')).not.toBeNull();
  });

  it('with OpenRouter, the running button becomes Stop and cancels', () => {
    const p = ai({ useOpenRouter: true, orRunning: true, formatting: true });
    render(<AiFieldButtons {...p} />);
    expect(byTitle('fmt').disabled).toBe(false);
    click(byTitle('fmt'));
    expect(p.onCancel).toHaveBeenCalledOnce();
    expect(p.onFormat).not.toHaveBeenCalled();
    expect(byTitle('gen').disabled).toBe(true); // one OpenRouter operation at a time
  });

  it('with OpenRouter, an operation on another field blocks both', () => {
    render(<AiFieldButtons {...ai({ useOpenRouter: true, orRunning: true })} />);
    expect(byTitle('gen').disabled).toBe(true);
    expect(byTitle('fmt').disabled).toBe(true);
  });
});

describe('LyricsField', () => {
  const props = (over = {}) => ({
    lyrics: 'la la', onChange: vi.fn(), instrumental: false, onInstrumentalChange: vi.fn(), canUndo: false,
    onUndo: vi.fn(), ai: ai(), t, ...over,
  });

  it('edits, clears and switches to instrumental', () => {
    const p = props();
    render(<LyricsField {...p} />);
    type(el.querySelector('textarea')!, 'new');
    expect(p.onChange).toHaveBeenLastCalledWith('new');
    click(el.querySelector('button:not([title])')!); // the bin
    expect(p.onChange).toHaveBeenLastCalledWith('');
    click(byTitle('vocal'));
    expect(p.onInstrumentalChange).toHaveBeenCalledWith(true);
  });

  it('shows Undo only when there is something to undo', () => {
    render(<LyricsField {...props()} />);
    expect(byTitle('undo')).toBeNull();
    const p = props({ canUndo: true });
    render(<LyricsField {...p} />);
    click(byTitle('undo'));
    expect(p.onUndo).toHaveBeenCalledOnce();
  });

  it('has no text box in instrumental', () => {
    render(<LyricsField {...props({ instrumental: true })} />);
    expect(el.querySelector('textarea')).toBeNull();
  });

  it('takes its height from the last drag and keeps the new one', () => {
    localStorage.setItem('acestep_lyrics_height', '200');
    render(<LyricsField {...props()} />);
    const area = el.querySelector('textarea')!;
    expect(area.style.height).toBe('200px');
    const handle = el.querySelector('.cursor-ns-resize')!;
    act(() => { handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(document.body.style.cursor).toBe('ns-resize');
    // happy-dom gives the field a top of 0: the new height is the mouse position.
    act(() => { window.dispatchEvent(new MouseEvent('mousemove', { clientY: 300 })); });
    expect(area.style.height).toBe('300px');
    act(() => { window.dispatchEvent(new MouseEvent('mousemove', { clientY: 900 })); }); // past 600: ignored
    expect(area.style.height).toBe('300px');
    act(() => { window.dispatchEvent(new MouseEvent('mouseup')); });
    expect(localStorage.getItem('acestep_lyrics_height')).toBe('300');
    expect(document.body.style.cursor).toBe('default');
  });
});

describe('StyleField', () => {
  const props = (over = {}) => ({
    style: '', onChange: vi.fn(), placeholder: 'empty means…', enhance: false, onEnhanceChange: vi.fn(),
    canUndo: false, onUndo: vi.fn(), token: null, ai: ai(), t, ...over,
  });
  const tags = () => Array.from(el.querySelectorAll('.rounded-full.border')).map((b) => b.textContent);

  it('shows what an empty field will use, and the saved styles', () => {
    render(<StyleField {...props()} />);
    expect(el.querySelector('textarea')!.placeholder).toBe('empty means…');
    expect(el.querySelector('[data-testid="saved-styles"]')).not.toBeNull();
  });

  it('a quick tag starts the field, or is added after a comma', () => {
    const p = props();
    render(<StyleField {...p} />);
    const first = el.querySelector('.rounded-full.border')!;
    click(first);
    expect(p.onChange).toHaveBeenLastCalledWith(first.textContent);
    const q = props({ style: 'rock' });
    render(<StyleField {...q} />);
    click(el.querySelector('.rounded-full.border')!);
    expect(q.onChange).toHaveBeenLastCalledWith(`rock, ${first.textContent}`);
  });

  it('shows six quick tags and the dice draws others', () => {
    render(<StyleField {...props()} />);
    const before = tags();
    expect(before).toHaveLength(6);
    // With 900-odd styles, three draws all equal to the first would be a broken dice.
    let changed = false;
    for (let i = 0; i < 3 && !changed; i++) {
      click(byTitle('refreshGenres'));
      changed = tags().join() !== before.join();
    }
    expect(changed).toBe(true);
  });

  it('switches Enhance', () => {
    const p = props({ enhance: true });
    render(<StyleField {...p} />);
    expect(byTitle('enhanceTooltip').textContent).toBe('ON');
    click(byTitle('enhanceTooltip'));
    expect(p.onEnhanceChange).toHaveBeenCalledWith(false);
  });
});

describe('AdvancedSettings', () => {
  const setters = new Proxy({}, { get: (target: any, k: string) => (target[k] ??= vi.fn()) });
  const props = (over = {}) => ({
    open: false, onToggleOpen: vi.fn(), settings: DEFAULT_GENERATION_SETTINGS, setters,
    selectedModel: 'acestep-v15-base', turboActive: false, onInferenceStepsChange: vi.fn(), onGuidanceScaleChange: vi.fn(),
    onLoadParamsFile: vi.fn(), uploadError: null,
    guidance: {
      cfgIntervalStart: 0, onCfgIntervalStartChange: vi.fn(), cfgIntervalEnd: 1, onCfgIntervalEndChange: vi.fn(),
      customTimesteps: '', onCustomTimestepsChange: vi.fn(), scoreScale: 0.5, onScoreScaleChange: vi.fn(),
      lmBatchChunkSize: 8, onLmBatchChunkSizeChange: vi.fn(),
    },
    fades: { fadeIn: 0, fadeOut: 0, onFadeInChange: vi.fn(), onFadeOutChange: vi.fn() },
    useOpenRouter: false, onUseOpenRouterChange: vi.fn(),
    lm: {
      lmBackend: 'pt' as const, onLmBackendChange: vi.fn(), lmModel: '', onLmModelChange: vi.fn(), lmOnDisk: null,
      applyError: null, lmEditingRef: { current: false }, modelSwitchStatus: null, onApply: vi.fn(), loraLoaded: false,
      activeLmModel: '',
    },
    useAiCover: false, onUseAiCoverChange: vi.fn(), token: null,
    seed: { seed: -1, randomSeed: true, onSeedChange: vi.fn(), onToggleRandomSeed: vi.fn(), retakeEnabled: false, onRetakeEnabledChange: vi.fn() },
    lmParams: { activeLmModel: '', showLmParams: false, onToggleShowLmParams: vi.fn() },
    audioCodes: '', onAudioCodesChange: vi.fn(),
    cotDebugValues: {} as any, onCotDebugToggle: vi.fn(), t: t as any, tf,
    ...over,
  });

  it('folded: only the header, which unfolds', () => {
    const p = props();
    render(<AdvancedSettings {...p} />);
    expect(el.textContent).toContain('advancedSettings');
    expect(el.textContent).not.toContain('bulkGenerate');
    click(el.querySelector('button')!);
    expect(p.onToggleOpen).toHaveBeenCalledOnce();
  });

  it('unfolded: bulk generation sets the count, and the panels are there', () => {
    const p = props({ open: true, settings: { ...DEFAULT_GENERATION_SETTINGS, bulkCount: 3 }, uploadError: 'bad file' });
    render(<AdvancedSettings {...p} />);
    expect(el.textContent).toContain('3 jobs');
    const five = Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '5')!;
    click(five);
    expect((setters as any).setBulkCount).toHaveBeenCalledWith(5);
    expect(el.textContent).toContain('bad file');
    expect(el.querySelector('[data-testid="or-toggle"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="ai-cover"]')).not.toBeNull();
    expect(el.querySelector('input[type="file"][accept=".json"]')).not.toBeNull();
  });
});
