// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import type { RollNote } from './pianoRollModel';

const abcjs = vi.hoisted(() => ({ fails: false, renderAbc: vi.fn((el: HTMLElement, abc: string, _params?: { clickListener?: (...a: unknown[]) => void }) => { el.innerHTML = `<svg data-abc="${abc.length}">${'<g class="abcjs-note"></g>'.repeat(32)}</svg>`; return []; }) }));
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

  it('offers to remove the notes that sound where no word is sung', async () => {
    localStorage.setItem('scoreWords', '1');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ words: [{ text: 'Je', time: 8 }, { text: 'chante', time: 9 }] }))));
    const onRemove = vi.fn();
    await open({ notes: [...notes.slice(0, 4), ...notes.slice(8)], sung: true, song: { ...song, audioUrl: '/audio/s.flac' }, onRemove });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    // n0 to n3, then two seconds of silence: a group of its own, without a word.
    expect(container.textContent).toContain(en.scoreUnsung.replace('{{count}}', '4'));
    act(() => { button(en.scoreUnsungRemove).click(); });
    expect(onRemove.mock.calls[0][0]).toEqual(notes.slice(0, 4).map(n => n.id));
    vi.unstubAllGlobals();
  });

  it('says which notes it wrote', async () => {
    const onWritten = vi.fn();
    const ghost = { ...notes[4], id: 'ghost', midi: 96, duration: 0.15, velocity: 0.3 };
    await open({ notes: [...notes, ghost], onWritten });
    const written = onWritten.mock.calls.at(-1)![0] as Set<string>;
    expect(written.has('n4')).toBe(true);
    expect(written.has('ghost')).toBe(false);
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

  it('downloads the same score for MuseScore and the like', async () => {
    let blob: Blob | undefined; let name = '';
    vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { blob = b as Blob; return 'blob:x'; });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
    await open();
    act(() => { button(en.scoreDownloadXml).click(); });
    expect(name).toBe('My song (Voix).musicxml');
    const xml = await blob!.text();
    expect(xml).toContain('<score-partwise version="4.0">');
    expect(xml).toContain('<part-name>Voix</part-name>');
    expect(xml.match(/<pitch>/g)).toHaveLength(32);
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

  describe('with the lyrics', () => {
    const sung = { ...song, audioUrl: '/audio/s.flac', lyrics: 'Je chante' };
    const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
    const box = () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const tick = async () => { await act(async () => { box().click(); await new Promise(r => setTimeout(r, 0)); }); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
    afterEach(() => vi.unstubAllGlobals());

    it('writes them under the notes once asked, and again at the next song without asking', async () => {
      answer(200, { words: [{ text: 'Je', time: 0.5 }, { text: 'chante', time: 1 }], matched: 2, total: 2 });
      await open({ song: sung, sung: true, token: 'tok' });
      expect(fetch).not.toHaveBeenCalled(); // half a minute of Whisper: only when asked
      expect(abc()).not.toContain('w:');
      await tick();
      expect(fetch).toHaveBeenCalledWith('/api/sung-words', expect.objectContaining({ method: 'POST', body: JSON.stringify({ audioUrl: '/audio/s.flac', lyrics: 'Je chante' }) }));
      expect(abc()).toContain('w:Je~ chan- _'); // the blanks keep the words apart on screen
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      let file: Blob | undefined;
      vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { file = b as Blob; return 'blob:x'; });
      act(() => { button(en.scoreDownload).click(); });
      expect(await file!.text()).toContain('w:Je chan- _');
      expect(container.textContent).toContain(en.scoreWordsGuess);
      act(() => root.unmount());
      root = createRoot(container);
      await open({ song: sung, sung: true, token: 'tok' });
      await act(async () => { await new Promise(r => setTimeout(r, 0)); });
      expect(abc()).toContain('w:Je');
      await tick();
      expect(abc()).not.toContain('w:');
    });
    it('says why there are none, and keeps the score', async () => {
      for (const [status, code, text] of [[503, 'NO_WHISPER', en.scoreWordsNoWhisper], [422, 'TOO_FEW_WORDS', en.scoreWordsTooFew], [409, 'training_running', en.scoreWordsTraining], [500, '', en.scoreWordsFailed]] as const) {
        localStorage.clear(); localStorage.setItem('language', 'en');
        answer(status, { error: 'x', code });
        await open({ song: { ...sung, audioUrl: `/audio/${status}.flac` }, sung: true, token: 'tok' });
        await tick();
        expect(container.textContent).toContain(text);
        expect(abc()).toContain('E4');
        act(() => root.unmount());
        root = createRoot(container);
      }
    });
    it('are not offered for a bass, nor without the audio of the song', async () => {
      await open({ song: sung, sung: false, token: 'tok' });
      expect(box()).toBeNull();
      await open({ song, sung: true, token: 'tok' });
      expect(box()).toBeNull();
    });
  });

  it('shows the note chosen in the piano roll, and tells it which one is clicked', async () => {
    const onSelect = vi.fn();
    await open({ selectedId: 'n2', onSelect });
    const drawn = [...container.querySelectorAll('.abcjs-note')];
    expect(drawn.map(g => g.classList.contains('text-pink-600')).indexOf(true)).toBe(2);
    await open({ selectedId: 'n5', onSelect });
    expect(drawn.filter(g => g.classList.contains('text-pink-600'))).toEqual([drawn[5]]);
    // abcjs finds the note under the pointer and says which one.
    act(() => { abcjs.renderAbc.mock.calls.at(-1)![2]!.clickListener!({}, 0, '', { selectableElement: drawn[7] }); });
    expect(onSelect).toHaveBeenCalledWith('n7');
  });

  it('closes on its button', async () => {
    await open();
    act(() => { button(en.analysisClose).click(); });
    expect(onClose).toHaveBeenCalled();
  });
});
