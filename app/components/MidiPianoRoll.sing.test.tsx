// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Midi } from '@tonejs/midi';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import { MelodyError } from '../services/melodyRender';
import { MidiPianoRoll } from './MidiPianoRoll';
import { SING_MELODY_EVENT } from './singMelody';

vi.mock('tone', () => ({ Transport: { stop: () => {}, cancel: () => {}, seconds: 0 }, start: async () => {}, PolySynth: class {}, Synth: class {}, Part: class {} }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));
vi.mock('../services/melodyRender', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/melodyRender')>()), melodyFile: vi.fn(),
}));
vi.mock('./singMelody', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./singMelody')>()), uploadMelody: vi.fn(),
}));
const { melodyFile } = await import('../services/melodyRender');
const { uploadMelody } = await import('./singMelody');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Sing this melody', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();
  const heard = vi.fn();
  const listener = (e: Event) => heard((e as CustomEvent).detail);

  beforeEach(async () => {
    localStorage.setItem('language', 'en');
    // A real one-note MIDI: the roll writes the notes back with @tonejs/midi before singing them.
    const song = new Midi();
    song.addTrack().addNote({ midi: 60, time: 0, duration: 1 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob([song.toArray()]))));
    vi.mocked(melodyFile).mockReset();
    vi.mocked(uploadMelody).mockReset();
    onClose.mockReset();
    heard.mockReset();
    window.addEventListener(SING_MELODY_EVENT, listener);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><MidiPianoRoll audioUrl="/a.flac" stemName="vocals" onClose={onClose} /></I18nProvider>); });
  });
  afterEach(() => {
    window.removeEventListener(SING_MELODY_EVENT, listener);
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const singButton = () => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(en.singThisMelody));

  it('makes the guide, imports it and opens it in Create', async () => {
    const file = new File(['RIFF'], 'vocals (melody).wav', { type: 'audio/wav' });
    vi.mocked(melodyFile).mockResolvedValue(file);
    vi.mocked(uploadMelody).mockResolvedValue({ id: 't1', audio_url: '/audio/m.wav', filename: 'vocals (melody).wav' });
    await act(async () => { singButton()!.click(); });
    expect(vi.mocked(melodyFile).mock.calls[0][1]).toBe('vocals');
    expect(uploadMelody).toHaveBeenCalledWith(file, 'tok');
    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('says why when there is nothing to sing, and stays open', async () => {
    vi.mocked(melodyFile).mockRejectedValue(new MelodyError('NO_NOTES'));
    await act(async () => { singButton()!.click(); });
    expect(container.textContent).toContain(en.melodyNoNotes);
    expect(uploadMelody).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
