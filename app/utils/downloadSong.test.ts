// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadSongAudio } from './downloadSong';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const saved = () => {
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  return names;
};

describe('downloading a song', () => {
  // Break: name every file `${title}.mp3`.
  it('keeps the extension of the audio file (a FLAC song, an imported WAV)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['x']))));
    const names = saved();
    await downloadSongAudio({ title: 'Night drive', audioUrl: '/audio/abc.flac' });
    await downloadSongAudio({ title: 'Demo', audioUrl: '/references/demo.WAV?v=2' });
    await downloadSongAudio({ title: '', audioUrl: '/audio/x.mp3' });
    expect(names).toEqual(['Night drive.flac', 'Demo.wav', 'song.mp3']);
  });

  // Break: save whatever comes back, without looking at the status.
  it('saves nothing when the server answers an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not found', { status: 404 })));
    const names = saved();
    await expect(downloadSongAudio({ title: 'Gone', audioUrl: '/audio/gone.mp3' })).rejects.toThrow('404');
    expect(names).toEqual([]);
  });
});
