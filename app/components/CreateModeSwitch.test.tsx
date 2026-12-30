import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { CreateModeSwitch, readCreateView, saveCreateView, CREATE_VIEW_KEY } from './CreateModeSwitch';
import { hasNothingToSend } from '../utils/nothingToSend';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const t = (k: string) => k;
const tf = (_k: string, f: string) => f;

function render(props: Partial<React.ComponentProps<typeof CreateModeSwitch>> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = vi.fn(); const onInstrumentalChange = vi.fn();
  act(() => root.render(<CreateModeSwitch view="custom" onChange={onChange} hidden={{ audio: false }} instrumental={false} onInstrumentalChange={onInstrumentalChange} status={null} t={t} tf={tf} {...props} />));
  return { host, onChange, onInstrumentalChange, done: () => { act(() => root.unmount()); host.remove(); } };
}

describe('CreateModeSwitch', () => {
  it('switches view on click', () => {
    const r = render();
    act(() => { (r.host.querySelector('[data-testid="create-view-simple"]') as HTMLElement).click(); });
    expect(r.onChange).toHaveBeenCalledWith('simple');
    r.done();
  });

  it('shows nothing extra in the custom view', () => {
    const r = render({ hidden: { audio: true } });
    expect(r.host.querySelector('[data-testid="create-simple-hidden"]')).toBeNull();
    r.done();
  });

  it('in the simple view, says the hidden audio is still used', () => {
    const r = render({ view: 'simple', hidden: { audio: true } });
    const note = r.host.querySelector('[data-testid="create-simple-hidden"]')!.textContent!;
    expect(note).toContain('audio');
    r.done();
  });

  it('stays quiet in the simple view when nothing hidden is filled', () => {
    const r = render({ view: 'simple' });
    expect(r.host.querySelector('[data-testid="create-simple-hidden"]')).toBeNull();
    r.done();
  });

  it('a model download or load shows on the row of the switch, which does not take the whole width', () => {
    const r = render({ status: 'Téléchargement de Turbo... 45%' });
    const status = r.host.querySelector('[data-testid="model-switch-status"]') as HTMLElement;
    expect(status.textContent).toBe('Téléchargement de Turbo... 45%');
    const tabs = r.host.querySelector('[role="tablist"]') as HTMLElement;
    expect(status.parentElement).toBe(tabs.parentElement);
    expect(tabs.className).not.toMatch(/(^|\s)w-full(\s|$)/);
    expect(tabs.className).toMatch(/(^|\s)shrink-0(\s|$)/);
    r.done();
  });

  it('shows no status when nothing is under way', () => {
    const r = render({ status: null });
    expect(r.host.querySelector('[data-testid="model-switch-status"]')).toBeNull();
    r.done();
  });

  it('keeps the instrumental choice reachable in the simple view', () => {
    const r = render({ view: 'simple' });
    act(() => { (r.host.querySelector('[data-testid="create-simple-instrumental"]') as HTMLInputElement).click(); });
    expect(r.onInstrumentalChange).toHaveBeenCalledWith(true);
    r.done();
  });
});

describe('remembered view', () => {
  it('defaults to the full panel and remembers the choice', () => {
    localStorage.removeItem(CREATE_VIEW_KEY);
    expect(readCreateView()).toBe('custom');
    saveCreateView('simple');
    expect(readCreateView()).toBe('simple');
    localStorage.setItem(CREATE_VIEW_KEY, 'junk');
    expect(readCreateView()).toBe('custom');
  });
});

describe('hasNothingToSend', () => {
  const none = { description: '', style: '', lyrics: '', referenceAudioUrl: '', sourceAudioUrl: '' };
  it('is true when everything is empty or blank', () => {
    expect(hasNothingToSend(none)).toBe(true);
    expect(hasNothingToSend({ ...none, description: '   ' })).toBe(true);
  });
  it('is false as soon as one source of content exists', () => {
    for (const k of Object.keys(none)) expect(hasNothingToSend({ ...none, [k]: 'x' })).toBe(false);
  });
});

describe('hasNothingToSend in the simple view', () => {
  const f = { description: '', style: 'rock', lyrics: 'la la', referenceAudioUrl: 'a.mp3', sourceAudioUrl: '' };
  it('blocks on an empty description even when hidden fields are filled', () => {
    expect(hasNothingToSend(f, 'simple')).toBe(true);
    expect(hasNothingToSend(f, 'custom')).toBe(false);
  });
  it('allows a description', () => {
    expect(hasNothingToSend({ ...f, description: 'une chanson', style: '' }, 'simple')).toBe(false);
  });
});
