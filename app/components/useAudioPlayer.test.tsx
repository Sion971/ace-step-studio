// The player's messages follow the language chosen since the start: the audio element's listeners are set up once, so
// they used to keep the words of the language of the first render.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAudioPlayer } from './useAudioPlayer';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

class FakeAudio extends EventTarget {
  static last: FakeAudio | null = null;
  src = ''; volume = 1; playbackRate = 1; currentTime = 0; duration = 0; paused = true; error: { code: number } | null = null;
  seekable = { length: 0 }; crossOrigin: string | null = null;
  constructor() { super(); FakeAudio.last = this; }
  load() {} play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; }
}

const toasts: string[] = [];
let root: Root;
const Host = ({ lang }: { lang: string }) => {
  useAudioPlayer({
    songs: [], setSongs: () => {}, selectedSong: null, setSelectedSong: () => {}, setShowRightSidebar: () => {},
    token: 'tok', showToast: (m) => { toasts.push(m); }, t: (k) => `${lang}:${k}`,
  });
  return null;
};

beforeEach(() => { toasts.length = 0; vi.stubGlobal('Audio', FakeAudio); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('player messages', () => {
  it('come in the language chosen since the start', async () => {
    root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Host lang="en" />); });
    await act(async () => { root.render(<Host lang="fr" />); });
    const audio = FakeAudio.last!;
    audio.error = { code: 4 };
    await act(async () => { audio.dispatchEvent(new Event('error')); });
    expect(toasts).toEqual(['fr:songNotAvailable']);
  });
});

describe('repeat one', () => {
  it('a replay the browser refuses shows the player stopped and leaves no unhandled error', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    let player: ReturnType<typeof useAudioPlayer> | null = null;
    const song = { id: 's1', title: 'One', audioUrl: '/audio/s1.mp3' } as never;
    const RepeatHost = () => {
      player = useAudioPlayer({
        songs: [song], setSongs: () => {}, selectedSong: null, setSelectedSong: () => {}, setShowRightSidebar: () => {},
        token: 'tok', showToast: () => {}, t: (k) => k,
      });
      return null;
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<RepeatHost />); });
    await act(async () => { player!.setRepeatMode('one'); player!.playSong(song); });
    const audio = FakeAudio.last!;
    expect(player!.isPlaying).toBe(true);
    audio.play = () => Promise.reject(Object.assign(new Error('refused'), { name: 'NotAllowedError' }));
    await act(async () => { audio.dispatchEvent(new Event('ended')); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    process.off('unhandledRejection', onUnhandled);
    expect(unhandled).toEqual([]);
    expect(player!.isPlaying).toBe(false);
  });
});
