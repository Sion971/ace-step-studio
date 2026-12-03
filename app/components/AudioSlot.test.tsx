// @vitest-environment happy-dom
// AudioSlot alone, with a fake useAudioSource: what each mode adds under the player. The panel tests (coverPrefill,
// reuseSettings…) cover the slot inside CreatePanel.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioSlot } from './AudioSlot';
import { DEFAULT_GENERATION_SETTINGS } from '../utils/generationSettings';

vi.mock('./AudioModeHeader', () => ({ AudioModeHeader: () => <span data-testid="header" /> }));
vi.mock('./AudioPlayerPanel', () => ({
  AudioPlayerPanel: (p: { hideSettings: boolean; isRepaintMode: boolean }) => (
    <span data-testid="player" data-hide-settings={String(p.hideSettings)} data-repaint={String(p.isRepaintMode)} />
  ),
}));
vi.mock('./TrackPicker', () => ({ TrackPicker: (p: { mode: string }) => <span data-testid="track" data-mode={p.mode} /> }));
vi.mock('./FlowEditSettings', () => ({ FlowEditSettings: () => <span data-testid="flow-edit" /> }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const fakeAudio = (over: Record<string, unknown> = {}) => ({
  activeAudioUrl: '', activeAudioMode: 'cover', activeAudioTitle: '', activeAudioTime: 0, activeAudioDuration: 0,
  activeAudioPlaying: false, activeAudioElRef: { current: null }, activeAudioInputRef: { current: null },
  audioAddMenuRef: { current: null }, audioMenuRef: { current: null }, audioMode: 'cover', audioTarget: 'source',
  changeAudioMode: vi.fn(), clearActiveAudio: vi.fn(), getAudioLabel: (u: string) => u, handleDrop: vi.fn(),
  isDraggingFile: false, isReferenceTarget: false, openAudioModal: vi.fn(), setShowAudioAddMenu: vi.fn(),
  setShowAudioMenu: vi.fn(), showAudioAddMenu: false, showAudioMenu: false, sourceAudioUrl: '', toggleAudio: vi.fn(),
  processingKind: null, processError: null, speedFactor: 1.25, speedKeepPitch: true, chooseSpeed: vi.fn(),
  extendSeconds: 30, setExtendSeconds: vi.fn(),
  ...over,
}) as any;

const props = (over: Record<string, unknown> = {}) => ({
  audio: fakeAudio(), settings: DEFAULT_GENERATION_SETTINGS, setters: {} as any, taskType: 'text2music',
  repaintingStart: 0, repaintingEnd: -1, onRepaintingStartChange: vi.fn(), onRepaintingEndChange: vi.fn(),
  isRepaintMode: false, isLegoMode: false, isRegionSelecting: false, isTrackMode: false, isExtendMode: false,
  isCropSelecting: false, outpaintActive: false, coverModeMissingSource: false, cropRegionUsable: false,
  onApplyCrop: vi.fn(), track: {} as any, formatTime: String, language: 'en', t: (k: string) => k,
  tf: (_k: string, f: string) => f, ...over,
});

const render = (p: ReturnType<typeof props>) => act(() => root.render(<AudioSlot {...p} />));
const click = (b: Element) => act(() => { b.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const q = (sel: string) => el.querySelector(sel);

describe('AudioSlot', () => {
  it('a file dropped on the slot goes to the current target', () => {
    const p = props();
    render(p);
    const slot = el.firstElementChild!;
    act(() => { slot.dispatchEvent(new Event('drop', { bubbles: true })); });
    expect(p.audio.handleDrop).toHaveBeenCalledWith(expect.anything(), 'source');
  });

  it('nothing under the player in a plain mode', () => {
    render(props());
    for (const sel of ['[data-speed-options]', '[data-extend-options]', '[data-crop-options]', '[data-reversing]',
      '[data-testid="track"]', '[data-testid="flow-edit"]']) expect(q(sel)).toBeNull();
  });

  it('Speed: the factors, the current one pressed, and the keep-pitch box', () => {
    const p = props({ audio: fakeAudio({ audioMode: 'speed' }) });
    render(p);
    const buttons = Array.from(el.querySelectorAll('[data-speed-options] button'));
    expect(buttons.length).toBeGreaterThan(1);
    const pressed = buttons.filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed.map((b) => b.textContent)).toEqual(['×1.25']);
    click(buttons[0]);
    expect(p.audio.chooseSpeed).toHaveBeenCalledWith(expect.any(Number), true);
  });

  it('Speed: waits while a change is running', () => {
    render(props({ audio: fakeAudio({ audioMode: 'speed', processingKind: 'speed' }) }));
    expect((q('[data-speed-options] button') as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-reversing]')!.textContent).toContain('changingSpeed');
  });

  it('Extend: the added lengths once a source is there, and the settings give way', () => {
    const p = props({ isExtendMode: true, outpaintActive: true, audio: fakeAudio({ audioMode: 'extend', sourceAudioUrl: '/a.mp3' }) });
    render(p);
    const plus60 = Array.from(el.querySelectorAll('[data-extend-options] button')).find((b) => b.textContent === '+60 s');
    click(plus60!);
    expect(p.audio.setExtendSeconds).toHaveBeenCalledWith(60);
    expect(q('[data-testid="player"]')!.getAttribute('data-hide-settings')).toBe('true');
  });

  it('Crop: Apply waits for a usable region', () => {
    const p = props({ isCropSelecting: true, isRegionSelecting: true });
    render(p);
    const apply = q('[data-crop-options] button') as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    render({ ...p, cropRegionUsable: true });
    click(q('[data-crop-options] button')!);
    expect(p.onApplyCrop).toHaveBeenCalledOnce();
    expect(q('[data-testid="player"]')!.getAttribute('data-repaint')).toBe('true'); // the region is drawn
  });

  it('a failed change says which, once it is over', () => {
    render(props({ audio: fakeAudio({ processError: { kind: 'crop', message: 'disk full' } }) }));
    expect(el.textContent).toContain('cropFailed disk full');
  });

  it('a track mode shows the track picker', () => {
    render(props({ isTrackMode: true, audio: fakeAudio({ audioMode: 'extract' }) }));
    expect(q('[data-testid="track"]')!.getAttribute('data-mode')).toBe('extract');
  });

  it('flow-edit only for a Cover with a source', () => {
    render(props({ audio: fakeAudio({ audioMode: 'cover', sourceAudioUrl: '/a.mp3' }) }));
    expect(q('[data-testid="flow-edit"]')).not.toBeNull();
    render(props({ audio: fakeAudio({ audioMode: 'repaint', sourceAudioUrl: '/a.mp3' }) }));
    expect(q('[data-testid="flow-edit"]')).toBeNull();
  });
});
