// The player's messages follow the language chosen since the start: the audio element's listeners are set up once, so
// they used to keep the words of the language of the first render.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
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
