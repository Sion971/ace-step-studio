import { afterEach, describe, expect, it, vi } from 'vitest';
import { melodySelection, sendMelodyToCreate, SING_MELODY_EVENT, uploadMelody, type MelodyTrack } from './singMelody';

const track: MelodyTrack = { id: 't1', audio_url: '/audio/m.wav', filename: 'Voix (mélodie).wav' };

describe('sending a melody to the Create panel', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the import as a melody source', () => {
    expect(melodySelection(track)).toEqual({ target: 'source', url: '/audio/m.wav', title: 'Voix (mélodie)', mode: 'melody' });
  });

  it('reaches a listener', () => {
    const heard = vi.fn();
    const listener = (e: Event) => heard((e as CustomEvent<MelodyTrack>).detail.id);
    window.addEventListener(SING_MELODY_EVENT, listener);
    sendMelodyToCreate(track);
    window.removeEventListener(SING_MELODY_EVENT, listener);
    expect(heard).toHaveBeenCalledWith('t1');
  });

  it('uploads the guide as an import, and says why it failed', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ track }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const file = new File(['RIFF'], 'Voix (mélodie).wav', { type: 'audio/wav' });
    await expect(uploadMelody(file, 'tok')).resolves.toEqual(track);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/reference-tracks');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect((init.body as FormData).get('audio')).toMatchObject({ name: 'Voix (mélodie).wav' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'File too large' }), { status: 413 })));
    await expect(uploadMelody(file, 'tok')).rejects.toThrow('File too large');
  });
});
