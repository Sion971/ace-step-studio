// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Midi } from '@tonejs/midi';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import { MidiPianoRoll } from './MidiPianoRoll';
import { initialView, pitchToY, rowHeight, timeToX } from './pianoRollView';

const heardSynth = vi.hoisted(() => [] as string[]);
vi.mock('tone', () => {
  class PolySynth { toDestination() { return this; } triggerAttackRelease() {} releaseAll() { heardSynth.push('release'); } dispose() { heardSynth.push('dispose'); } }
  return {
    Transport: { stop: () => {}, cancel: () => {}, start: () => {}, seconds: 0 }, start: async () => {},
    PolySynth, Synth: class {}, Part: class { start() { return this; } stop() {} dispose() {} loop = false },
    Frequency: () => ({ toFrequency: () => 440 }),
  };
});
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));
vi.mock('./singMelody', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./singMelody')>()), uploadMelody: vi.fn(async () => ({ id: 't', audio_url: '/a', filename: 'a.wav' })),
}));
const renderSpy = vi.fn(async () => new Float32Array(4));
vi.mock('../services/melodyRender', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/melodyRender')>();
  // The real melodyFile (its errors included), with the audio rendering replaced: no Web Audio in happy-dom.
  return { ...real, melodyFile: vi.fn((m: Midi, name: string, suffix: string) => real.melodyFile(m, name, suffix, renderSpy)) };
});
const scoreProps = vi.hoisted(() => ({ last: null as null | { notes: { id: string; midi: number; edited?: boolean }[]; song?: { title?: string }; selectedId?: string | null; onSelect?: (id: string) => void; sung?: boolean; onWritten?: (ids: Set<string>) => void; onRemove?: (ids: string[]) => void; onClose: () => void } }));
vi.mock('./ScoreView', () => ({ ScoreView: (p: NonNullable<typeof scoreProps.last>) => { scoreProps.last = p; return <div>the score</div>; } }));
const { melodyFile } = await import('../services/melodyRender');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The roll the tests open: 60 at 0 s, a 30 ms blip of 62 at 1 s, 64 at 2 s. Pitch range shown: 48..76.
function songBytes(): ArrayBuffer {
  const midi = new Midi();
  const track = midi.addTrack();
  track.addNote({ midi: 60, time: 0, duration: 0.5 });
  track.addNote({ midi: 62, time: 1, duration: 0.03 });
  track.addNote({ midi: 64, time: 2, duration: 0.5 });
  return midi.toArray().buffer as ArrayBuffer;
}
const view = initialView(1000, 400, [48, 76]);
const centreOf = (midi: number, time: number, duration: number) => ({
  x: timeToX(view, time + duration / 2), y: pitchToY(view, midi) + rowHeight(view) / 2,
});

describe('editing in the piano roll', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();
  const roll = () => container.querySelector('[data-testid="piano-roll"]') as HTMLElement;
  const text = () => container.textContent ?? '';
  const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(label) || b.title === label)!;
  const pointer = (type: string, x: number, y: number) =>
    act(() => { roll().dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 })); });
  const key = (target: HTMLElement, k: string, mods: KeyboardEventInit = {}) =>
    act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...mods })); });

  beforeEach(async () => {
    localStorage.setItem('language', 'en');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob([songBytes()]))));
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      { left: 0, top: 0, width: 1000, height: 400, right: 1000, bottom: 400, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    vi.mocked(melodyFile).mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    onClose.mockReset();
    await act(async () => { root.render(<I18nProvider><MidiPianoRoll audioUrl="/a.flac" stemName="vocals" song={{ id: 's', title: 'Song' }} onClose={onClose} /></I18nProvider>); });
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Clean removes the debris and Undo brings it back', () => {
    expect(text()).toContain('3 notes');
    act(() => { button(en.pianoRollClean).click(); });
    expect(text()).toContain('2 notes');
    key(roll(), 'z', { ctrlKey: true });
    expect(text()).toContain('3 notes');
  });

  it('a vertical drag changes the pitch, and Sing uses the edited notes', async () => {
    const c = centreOf(60, 0, 0.5);
    pointer('pointerdown', c.x, c.y);
    pointer('pointermove', c.x, c.y - 3 * rowHeight(view));
    pointer('pointerup', c.x, c.y - 3 * rowHeight(view));
    await act(async () => { button(en.singThisMelody).click(); });
    const sung = vi.mocked(melodyFile).mock.calls[0][0] as Midi;
    expect(sung.tracks.flatMap(tr => tr.notes).map(n => n.midi).sort()).toEqual([62, 63, 64]);
  });

  it('Delete removes the selected note, but not while typing elsewhere', () => {
    const c = centreOf(64, 2, 0.5);
    pointer('pointerdown', c.x, c.y);
    pointer('pointerup', c.x, c.y);
    const input = document.createElement('input');
    document.body.appendChild(input);
    key(input, 'Delete');
    expect(text()).toContain('3 notes');
    key(roll(), 'Delete');
    expect(text()).toContain('2 notes');
    input.remove();
  });

  it('a quick flick keeps its last step', async () => {
    // Down, move and up in one go, with no render between them: the drop must use where the note was dragged to.
    const c = centreOf(60, 0, 0.5);
    act(() => {
      for (const [type, y] of [['pointerdown', c.y], ['pointermove', c.y - 2 * rowHeight(view)], ['pointerup', c.y - 2 * rowHeight(view)]] as const) {
        roll().dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: c.x, clientY: y, pointerId: 1, button: 0 }));
      }
    });
    await act(async () => { button(en.singThisMelody).click(); });
    const sung = vi.mocked(melodyFile).mock.calls[0][0] as Midi;
    expect(sung.tracks.flatMap(tr => tr.notes).map(n => n.midi).sort()).toEqual([62, 62, 64]);
  });

  it('a click on the background during playback plays from there', async () => {
    const Tone = await import('tone');
    await act(async () => { container.querySelector<HTMLButtonElement>('button.rounded-full')!.click(); });
    const empty = { x: timeToX(view, 2), y: pitchToY(view, 74) + 2 };
    pointer('pointerdown', empty.x, empty.y);
    pointer('pointerup', empty.x, empty.y);
    await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    expect(Tone.Transport.seconds).toBeCloseTo(2, 2);
  });

  it('Listen plays the real recording from the chosen note, never with the synth', async () => {
    const Tone = await import('tone');
    const synth = vi.spyOn(Tone.Transport, 'start');
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => {});
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const c = centreOf(64, 2, 0.5);
    pointer('pointerdown', c.x, c.y);
    pointer('pointerup', c.x, c.y);
    await act(async () => { button(en.pianoRollListenAudio).click(); });
    expect(play).toHaveBeenCalledTimes(1);
    expect((play.mock.contexts[0] as HTMLMediaElement).currentTime).toBeCloseTo(1.9, 2);
    expect(synth).not.toHaveBeenCalled();
    // The notes instead: the recording stops.
    pause.mockClear();
    await act(async () => { container.querySelector<HTMLButtonElement>('button.rounded-full')!.click(); });
    expect(pause).toHaveBeenCalled();
    expect(synth).toHaveBeenCalledTimes(1);
  });

  it('Stop silences the note under way, and closing the window gives the synth back', async () => {
    heardSynth.length = 0;
    await act(async () => { button(en.pianoRollPlayNotes).click(); });
    act(() => { button(en.pianoRollPlayNotes).click(); });
    expect(heardSynth).toEqual(['release']);
    act(() => root.render(null));
    expect(heardSynth.at(-1)).toBe('dispose');
  });

  it('says so when the recording cannot be played', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('no', 'NotSupportedError'));
    await act(async () => { button(en.pianoRollListenAudio).click(); });
    expect(text()).toContain(en.pianoRollListenFailed);
  });

  it('tells how many notes the score leaves out, and marks those changed by hand', async () => {
    await act(async () => { button(en.scoreButton).click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    const [first, , last] = scoreProps.last!.notes;
    act(() => { scoreProps.last!.onWritten!(new Set([first.id, last.id])); });
    expect(text()).toContain(en.pianoRollLeftOut.replace('{{count}}', '1'));
    act(() => { scoreProps.last!.onWritten!(new Set(scoreProps.last!.notes.map(n => n.id))); });
    expect(text()).not.toContain(en.pianoRollLeftOut.replace('{{count}}', '0'));
    const c = centreOf(60, 0, 0.5);
    pointer('pointerdown', c.x, c.y);
    pointer('pointermove', c.x, c.y - 3 * rowHeight(view));
    pointer('pointerup', c.x, c.y - 3 * rowHeight(view));
    expect(scoreProps.last!.notes.filter(n => n.edited).map(n => n.midi)).toEqual([63]);
  });

  it('removes the notes the score names in one step, that one Undo brings back', async () => {
    await act(async () => { button(en.scoreButton).click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    const [a, b] = scoreProps.last!.notes;
    act(() => { scoreProps.last!.onRemove!([a.id, b.id]); });
    expect(text()).toContain('1 notes');
    key(roll(), 'z', { ctrlKey: true });
    expect(text()).toContain('3 notes');
  });

  it('a drag cut short still counts as one edit', async () => {
    const c = centreOf(60, 0, 0.5);
    pointer('pointerdown', c.x, c.y);
    pointer('pointermove', c.x, c.y - 2 * rowHeight(view));
    pointer('pointercancel', c.x, c.y - 2 * rowHeight(view));
    key(roll(), 'z', { ctrlKey: true });
    await act(async () => { button(en.singThisMelody).click(); });
    const sung = vi.mocked(melodyFile).mock.calls[0][0] as Midi;
    expect(sung.tracks.flatMap(tr => tr.notes).map(n => n.midi).sort()).toEqual([60, 62, 64]);
  });

  it('Sheet music opens on the edited notes with the song, and closing it leaves the roll', async () => {
    act(() => { button(en.pianoRollClean).click(); });
    await act(async () => { button(en.scoreButton).click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(text()).toContain('the score');
    expect(scoreProps.last!.notes.map(n => n.midi)).toEqual([60, 64]);
    expect(scoreProps.last!.song?.title).toBe('Song');
    act(() => { scoreProps.last!.onClose(); });
    expect(text()).not.toContain('the score');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stands beside the score, which follows each edit and shares the chosen note', async () => {
    await act(async () => { button(en.scoreButton).click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    // Side by side: neither covers the other.
    const both = container.querySelector('[data-testid="roll-and-score"]')!;
    expect(both.contains(roll())).toBe(true);
    expect(both.textContent).toContain('the score');
    const c = centreOf(60, 0, 0.5);
    pointer('pointerdown', c.x, c.y);
    pointer('pointermove', c.x, c.y - 3 * rowHeight(view));
    pointer('pointerup', c.x, c.y - 3 * rowHeight(view));
    expect(scoreProps.last!.notes.map(n => n.midi).sort()).toEqual([62, 63, 64]);
    const moved = scoreProps.last!.notes.find(n => n.midi === 63)!;
    expect(scoreProps.last!.selectedId).toBe(moved.id);
    // A note clicked on the score is the one Delete removes in the roll.
    const other = scoreProps.last!.notes.find(n => n.midi === 64)!;
    act(() => { scoreProps.last!.onSelect!(other.id); });
    expect(scoreProps.last!.selectedId).toBe(other.id);
    key(roll(), 'Delete');
    expect(scoreProps.last!.notes.map(n => n.midi).sort()).toEqual([62, 63]);
  });

  it('opens on the score at once when asked, beside the roll', async () => {
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><MidiPianoRoll audioUrl="/b.flac" stemName="vocals" openScore onClose={onClose} /></I18nProvider>); });
    await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    expect(text()).toContain('the score');
    expect(scoreProps.last!.notes).toHaveLength(3);
  });

  it('tells the server which stem is the voice, so that faint leftovers are not written', async () => {
    const sent = async (audioUrl: string) => {
      vi.mocked(fetch).mockClear();
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => { root.render(<I18nProvider><MidiPianoRoll audioUrl={audioUrl} stemName="x" onClose={onClose} /></I18nProvider>); });
      return (vi.mocked(fetch).mock.calls.find(c => c[0] === '/api/midi/convert')![1]!.body as FormData).get('voice');
    };
    expect(await sent('/api/demucs/stems/abc/vocals.wav')).toBe('1');
    expect(await sent('/api/demucs/stems/abc/bass.wav')).toBeNull();
    expect(await sent('/audio/u/song.flac')).toBeNull();
  });

  it('says that no note was heard, instead of a parsing error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ warning: 'none', noteCount: 0 }), { headers: { 'Content-Type': 'application/json' } })));
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><MidiPianoRoll audioUrl="/c.flac" stemName="drums" openScore onClose={onClose} /></I18nProvider>); });
    await act(async () => { await new Promise(r => setTimeout(r, 5)); });
    expect(text()).toContain(en.midiNoNotes);
    expect(text()).not.toContain('the score');
  });

  it('with every note gone, Sing says there is no melody', async () => {
    for (const [m, time, d] of [[60, 0, 0.5], [62, 1, 0.03], [64, 2, 0.5]] as const) {
      const c = centreOf(m, time, d);
      pointer('pointerdown', c.x, c.y);
      pointer('pointerup', c.x, c.y);
      key(roll(), 'Delete');
    }
    expect(text()).toContain('0 notes');
    await act(async () => { button(en.singThisMelody).click(); });
    expect(text()).toContain(en.melodyNoNotes);
    expect(renderSpy).not.toHaveBeenCalled();
  });

  it('asks before closing with edits that would be lost, and closes freely without any', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const backdrop = container.querySelector('.fixed') as HTMLElement;
    act(() => { backdrop.click(); });
    expect(confirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => { button(en.pianoRollClean).click(); });
    act(() => { backdrop.click(); });
    expect(confirm).toHaveBeenCalledWith(en.pianoRollUnsavedConfirm);
    expect(onClose).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    act(() => { backdrop.click(); });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
