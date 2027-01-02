// The player's messages follow the language chosen since the start: the audio element's listeners are set up once, so
// they used to keep the words of the language of the first render.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAudioPlayer } from './useAudioPlayer';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

class FakeAudio extends EventTarget {
  static last: FakeAudio | null = null;
  src = ''; volume = 1; playbackRate = 1; defaultPlaybackRate = 1; plays = 0; currentTime = 0; duration = 0; paused = true; error: { code: number } | null = null;
  seekable = { length: 0 }; crossOrigin: string | null = null;
  constructor() { super(); FakeAudio.last = this; }
  load() { this.playbackRate = this.defaultPlaybackRate; /* as a browser does */ } play() { this.paused = false; this.plays++; return Promise.resolve(); } pause() { this.paused = true; }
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

describe('from one song to the next', () => {
  let player: ReturnType<typeof useAudioPlayer>;
  const song = (id: string, over = {}) => ({ id, title: id, audioUrl: `/audio/${id}.mp3`, ...over }) as never;
  const start = async (songs: never[]) => {
    const ListHost = () => {
      player = useAudioPlayer({
        songs, setSongs: () => {}, selectedSong: null, setSelectedSong: () => {}, setShowRightSidebar: () => {},
        token: 'tok', showToast: () => {}, t: (k) => k,
      });
      return null;
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<ListHost />); });
    await act(async () => { player.playSong(songs[0], songs); });
    return FakeAudio.last!;
  };
  const end = (audio: FakeAudio) => act(async () => { audio.paused = true; audio.currentTime = 60; audio.dispatchEvent(new Event('ended')); });

  it('keeps the speed chosen', async () => {
    const audio = await start([song('a'), song('b')]);
    await act(async () => { player.setPlaybackRate(1.5); });
    await end(audio);
    expect(player.currentSong!.id).toBe('b');
    expect(audio.playbackRate).toBe(1.5);
  });

  it.each([[false], [true]])('"repeat all" goes on with a single song (shuffle: %s)', async (shuffle) => {
    const audio = await start([song('a'), song('making', { audioUrl: '', isGenerating: true })]);
    if (shuffle) await act(async () => { player.setIsShuffle(true); });
    for (let i = 0; i < 5; i++) {
      await end(audio);
      expect([audio.paused, audio.currentTime, player.isPlaying]).toEqual([false, 0, true]);
    }
    await act(async () => { player.setRepeatMode('none'); });
    await end(audio);
    expect(player.isPlaying).toBe(false);
  });

  it('shuffle always finds another song to play', async () => {
    const audio = await start([song('a'), song('making', { audioUrl: '', isGenerating: true }), song('b')]);
    await act(async () => { player.setIsShuffle(true); });
    let before = 'a';
    for (let i = 0; i < 40; i++) {
      await end(audio);
      expect([player.isPlaying, player.currentSong!.id]).toEqual([true, before === 'a' ? 'b' : 'a']);
      before = player.currentSong!.id;
      await act(async () => { audio.currentTime = 1; audio.dispatchEvent(new Event('timeupdate')); });
      await act(async () => { player.playPrevious(); });
      expect(player.currentSong!.id).not.toBe(before);
      before = player.currentSong!.id;
    }
  });
});

describe('the space bar', () => {
  it('presses the button chosen with the keyboard, and plays or pauses anywhere else, also after a click on a button', async () => {
    let player: ReturnType<typeof useAudioPlayer>;
    const song = { id: 'a', title: 'a', audioUrl: '/a.mp3' } as never;
    const SpaceHost = () => {
      player = useAudioPlayer({
        songs: [song], setSongs: () => {}, selectedSong: null, setSelectedSong: () => {}, setShowRightSidebar: () => {},
        token: 'tok', showToast: () => {}, t: (k) => k,
      });
      return <button><span /></button>;
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const box = document.body.appendChild(document.createElement('div'));
    root = createRoot(box);
    await act(async () => { root.render(<SpaceHost />); });
    await act(async () => { player.playSong(song); });
    const button = box.querySelector('button')!;
    const press = async (code: string, target: EventTarget = button) => {
      const e = new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true });
      await act(async () => { target.dispatchEvent(e); });
      return e.defaultPrevented;
    };
    await act(async () => { button.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect([await press('Space'), player!.isPlaying]).toEqual([true, false]);
    await press('Tab');
    expect([await press('Space'), player!.isPlaying]).toEqual([false, false]);
    expect([await press('Space', document.body), player!.isPlaying]).toEqual([true, true]);
    box.remove();
  });
});

it('an import played is not counted: the server has no plays for it', async () => {
  let player: ReturnType<typeof useAudioPlayer>;
  const ListHost = () => {
    player = useAudioPlayer({ songs: [], setSongs: () => {}, selectedSong: null, setSelectedSong: () => {}, setShowRightSidebar: () => {}, token: 'tok', showToast: () => {}, t: (k) => k });
    return null;
  };
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<ListHost />); });
  const played = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith('/play'));
  await act(async () => { player.playSong({ id: 'upload_t1', title: 'i', audioUrl: '/audio/i.mp3' } as never); });
  expect(played()).toEqual([]);
  await act(async () => { player.playSong({ id: 's1', title: 's', audioUrl: '/audio/s.mp3' } as never); });
  expect(played()).toHaveLength(1);
});
