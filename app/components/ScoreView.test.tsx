// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import type { RollNote } from './pianoRollModel';

const abcjs = vi.hoisted(() => ({ fails: false, renderAbc: vi.fn((el: HTMLElement, abc: string) => { el.innerHTML = `<svg data-abc="${abc.length}"></svg>`; return []; }) }));
vi.mock('abcjs', () => ({ get default() { if (abcjs.fails) throw new Error('no file'); return { renderAbc: abcjs.renderAbc }; } }));
const { ScoreView } = await import('./ScoreView');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 32 quarter notes at 120 BPM, the first one half a second in.
const notes: RollNote[] = Array.from({ length: 32 }, (_, i) => ({ id: `n${i}`, track: 0, midi: 64 + (i % 3), time: 0.5 + i * 0.5, duration: 0.5, velocity: 0.8 }));
const song = { id: 's1', title: 'My song', bpm: 120, keyScale: 'E major', timeSignature: '4' };

describe('the score window', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();
  const open = async (props: Partial<Parameters<typeof ScoreView>[0]> = {}) => {
    await act(async () => { root.render(<I18nProvider><ScoreView notes={notes} stemName="Voix" song={song} onClose={onClose} {...props} /></I18nProvider>); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  };
  const abc = () => abcjs.renderAbc.mock.calls.at(-1)![1];
  const field = (label: string) => [...container.querySelectorAll('label')].find(l => l.textContent?.includes(label))!.querySelector('input,select') as HTMLInputElement | HTMLSelectElement;
  const set = (label: string, value: string) => act(async () => {
    const el = field(label);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 0));
  });
  const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(label) || b.title === label)!;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    abcjs.fails = false;
    abcjs.renderAbc.mockClear();
    onClose.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

  it("draws the notes with the song's title, tempo, key and meter", async () => {
    await open();
    expect(abc()).toContain('T:My song (Voix)\nM:4/4\nL:1/16\nQ:1/4=120\nK:E\n');
    expect(abc()).toContain('z4 E4 =F4 ^F4 |');
    expect(container.textContent).not.toContain(en.scoreBpmUnknown);
  });

  it('draws again when a setting changes', async () => {
    await open();
    await set(en.scoreMeter, '3');
    expect(abc()).toContain('M:3/4');
    await set(en.scoreKey, 'G major');
    expect(abc()).toContain('K:G\n');
    await set(en.scoreShift, '1');
    expect(abc().split('\n')[6]).toMatch(/^z8 E4/);
    await set(en.scoreGrid, '8');
    await set(en.scoreTempo, '60');
    expect(abc()).toContain('Q:1/4=60');
  });

  it('waits for a whole tempo while one is being typed', async () => {
    await open();
    await set(en.scoreTempo, '');
    expect(abc()).toContain('Q:1/4=120');
  });

  it('keeps the shift for the next stem of the same song, not for another song', async () => {
    await open();
    await set(en.scoreShift, '-0.5');
    act(() => root.unmount());
    root = createRoot(container);
    await open({ stemName: 'Basse' });
    expect(field(en.scoreShift).value).toBe('-0.5');
    act(() => root.unmount());
    root = createRoot(container);
    await open({ song: { ...song, id: 's2' } });
    expect(field(en.scoreShift).value).toBe('0');
  });

  it('says what it does not know, and that 6/8 is shown in 4/4', async () => {
    await open({ song: { id: 's3', title: 'X', bpm: 0, keyScale: '', timeSignature: '6' } });
    // Its key is guessed: the notes are E, F and F sharp.
    for (const text of [en.scoreBpmUnknown, en.scoreKeyUnknown, en.scoreMeterFallback]) expect(container.textContent).toContain(text);
    expect(abc()).toContain('Q:1/4=120\nK:');
    expect((field(en.scoreKey) as HTMLSelectElement).value).not.toBe('');
    await set(en.scoreMeter, '3');
    expect(container.textContent).not.toContain(en.scoreMeterFallback);
  });

  it('downloads the ABC text under the name of the song and stem', async () => {
    let blob: Blob | undefined; let name = '';
    vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { blob = b as Blob; return 'blob:x'; });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
    await open({ song: { ...song, title: 'A/B: c?' } });
    act(() => { button(en.scoreDownload).click(); });
    expect(name).toBe('A B c (Voix).abc');
    expect(await blob!.text()).toBe(abc());
  });

  it('prints the score alone, from a page of its own', async () => {
    await open();
    // happy-dom gives a frame no document: one is put in its place.
    const sheet = document.implementation.createHTMLDocument();
    const print = vi.fn();
    vi.spyOn(HTMLIFrameElement.prototype, 'contentDocument', 'get').mockReturnValue(sheet);
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({ print, focus: () => {}, addEventListener: () => {} } as unknown as ReturnType<typeof window.open> & object);
    act(() => { button(en.scorePrint).click(); });
    expect(print).toHaveBeenCalledTimes(1);
    expect(sheet.body.innerHTML).toContain('<svg');
    expect(sheet.body.innerHTML).not.toContain(en.scorePrint);
  });

  it('says so when the drawing part cannot be loaded, and still offers the .abc', async () => {
    abcjs.fails = true;
    await open();
    expect(container.textContent).toContain(en.scoreLoadFailed);
    expect(button(en.scoreDownload).disabled).toBe(false);
    expect(button(en.scorePrint).disabled).toBe(true);
  });

  it('has nothing to draw without notes', async () => {
    await open({ notes: [] });
    expect(container.textContent).toContain(en.melodyNoNotes);
    expect(abcjs.renderAbc).not.toHaveBeenCalled();
  });

  it('closes on its button', async () => {
    await open();
    act(() => { button(en.analysisClose).click(); });
    expect(onClose).toHaveBeenCalled();
  });
});
