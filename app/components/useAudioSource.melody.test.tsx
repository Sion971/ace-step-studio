// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/en';
import { MelodyError } from '../services/melodyRender';
import { useAudioSource, type UseAudioSourceOptions } from './useAudioSource';

vi.mock('../services/melodyRender', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/melodyRender')>();
  return { ...real, melodyFile: vi.fn() };
});
const { melodyFile } = await import('../services/melodyRender');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Hook = ReturnType<typeof useAudioSource>;

function options(over: Partial<UseAudioSourceOptions> = {}): UseAudioSourceOptions {
  return {
    token: 'tok', createdSongs: [], importedSongs: [], setAudioCoverStrength: vi.fn(), setCoverNoiseStrength: vi.fn(),
    offerAnalysis: vi.fn(), analysisAuto: true, reversedSuffix: 'reversed', speedLabel: f => `×${f}`, extendedSuffix: 'extended',
    melodySuffix: 'melody',
    melodyMessages: { NO_NOTES: en.melodyNoNotes, TOO_LONG: en.melodyTooLong, BAD_MIDI: en.melodyBadMidi },
    signInMessages: { upload: en.signInToUpload, process: en.signInFirst },
    title: 'Mon titre', setTitle: vi.fn(), style: 'ballad', setStyle: vi.fn(), lyrics: 'la la', setLyrics: vi.fn(),
    bpm: 0, setBpm: vi.fn(), keyScale: '', setKeyScale: vi.fn(), timeSignature: '', setTimeSignature: vi.fn(),
    vocalLanguage: 'fr', setVocalLanguage: vi.fn(), instrumental: false, setInstrumental: vi.fn(),
    ...over,
  };
}

describe('a melody in the Create panel', () => {
  let container: HTMLDivElement;
  let root: Root;
  let hook: Hook;
  const mount = (opts: UseAudioSourceOptions) => {
    function Harness() { hook = useAudioSource(opts); return null; }
    act(() => root.render(<Harness />));
  };
  const fetchMock = vi.fn();

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => new Response(JSON.stringify(
      url === '/api/reference-tracks' ? { track: { id: 't1', audio_url: '/audio/m.wav', filename: 'chant (melody).wav' } } : { tracks: [] },
    ), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(melodyFile).mockReset();
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

  it('turns a .mid into a melody cover with low settings and no analysis', async () => {
    vi.mocked(melodyFile).mockResolvedValue(new File(['RIFF'], 'chant (melody).wav', { type: 'audio/wav' }));
    const opts = options();
    mount(opts);
    await act(async () => { await hook.uploadReferenceTrack(new File(['MThd'], 'chant.mid'), 'source'); });
    const upload = fetchMock.mock.calls.find(([url]) => url === '/api/reference-tracks')!;
    expect(((upload[1] as RequestInit).body as FormData).get('audio')).toMatchObject({ name: 'chant (melody).wav' });
    expect(opts.setAudioCoverStrength).toHaveBeenLastCalledWith(0.05);
    expect(opts.setCoverNoiseStrength).toHaveBeenLastCalledWith(0);
    expect(opts.offerAnalysis).not.toHaveBeenCalled();
    expect(hook.audioMode).toBe('melody');
    expect(hook.sourceAudioUrl).toBe('/audio/m.wav');
    expect(hook.taskType).toBe('cover');
  });

  it('keeps the title, lyrics and language typed', () => {
    const opts = options();
    mount(opts);
    act(() => { hook.applyAudioTargetUrl('source', '/audio/m.wav', 'Chant (melody)', 'melody'); });
    expect(opts.setTitle).not.toHaveBeenCalled();
    expect(opts.setLyrics).not.toHaveBeenCalled();
    expect(opts.setVocalLanguage).not.toHaveBeenCalled();
    expect(opts.setStyle).not.toHaveBeenCalled();
    expect(hook.taskType).toBe('cover');
    expect(opts.setAudioCoverStrength).toHaveBeenLastCalledWith(0.05);
  });

  it('leaves the mode as it was when a .mid cannot be sung', async () => {
    vi.mocked(melodyFile).mockRejectedValue(new MelodyError('BAD_MIDI'));
    mount(options());
    const before = hook.audioMode;
    await act(async () => { await hook.uploadReferenceTrack(new File(['x'], 'broken.mid'), 'source'); });
    expect(hook.audioMode).toBe(before);
    expect(hook.melodyError).toBe(en.melodyBadMidi);
    expect(hook.isRenderingMelody).toBe(false);
  });

  it('keeps the fields typed when Melody is chosen with a song loaded', () => {
    const song = { id: 's1', title: 'Old song', lyrics: 'old words', style: 'rock', audioUrl: '/audio/s.flac', bpm: 120,
      keyScale: 'C major', timeSignature: '4', duration: '2:00', coverUrl: '', createdAt: new Date(), tags: [], isPublic: false,
      generationParams: { vocalLanguage: 'en' } };
    const opts = options({ createdSongs: [song as never] });
    mount(opts);
    act(() => { hook.applyAudioTargetUrl('reference', '/audio/s.flac', 'Old song', 'inspiration'); });
    act(() => { hook.changeAudioMode('melody'); });
    expect(hook.audioMode).toBe('melody');
    expect(opts.setLyrics).not.toHaveBeenCalled();
    expect(opts.setTitle).not.toHaveBeenCalled();
    expect(opts.setAudioCoverStrength).toHaveBeenLastCalledWith(0.05);
  });

  it('uploads nothing for a MIDI without notes, and says why', async () => {
    vi.mocked(melodyFile).mockRejectedValue(new MelodyError('NO_NOTES'));
    mount(options());
    await act(async () => { await hook.uploadReferenceTrack(new File(['MThd'], 'drums.mid'), 'source'); });
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/reference-tracks')).toBe(false);
    expect(hook.melodyError).toBe(en.melodyNoNotes);
  });

  it('an import the server refuses to delete stays listed, and the window says why', async () => {
    const track = { id: 't1', audio_url: '/audio/a.mp3', filename: 'a.mp3' };
    let status = 500;
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => init?.method === 'DELETE'
      ? new Response(JSON.stringify({ error: 'The file is in use' }), { status }) : new Response(JSON.stringify({ tracks: [track] })));
    const onReferenceTracksChanged = vi.fn();
    mount(options({ onReferenceTracksChanged }));
    await act(async () => { hook.openAudioModal('source'); });
    await act(async () => { await hook.deleteReferenceTrack('t1'); });
    expect([hook.referenceTracks.length, hook.uploadError]).toEqual([1, 'The file is in use']);
    status = 404; // gone already, from another tab
    await act(async () => { await hook.deleteReferenceTrack('t1'); });
    expect([hook.referenceTracks.length, hook.uploadError]).toEqual([0, null]);
    expect(onReferenceTracksChanged).toHaveBeenCalledWith('t1');
  });
});
