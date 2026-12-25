// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { Player } from './Player';
import type { Song } from '../types';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));
vi.mock('../context/ResponsiveContext', () => ({ useResponsive: () => ({ isMobile: false }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const song = { id: 's1', title: 'One', style: 'pop', audioUrl: '/a.mp3', coverUrl: '', duration: '1:00', tags: [], createdAt: new Date() } as unknown as Song;

describe('muting and unmuting the player', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  // Break: unmute to a fixed 0.8.
  it('gives back the volume used before the mute', () => {
    const onVolumeChange = vi.fn();
    const render = (volume: number) => act(() => root.render(
      <I18nProvider>
        <Player onOpenVideo={() => {}} onAddToPlaylist={() => {}} onAddToWorkspace={() => {}} onDelete={() => {}} onReusePrompt={() => {}} onUseAsReference={() => {}} onCoverSong={() => {}} currentSong={song} isPlaying={false} onTogglePlay={vi.fn()} currentTime={0} duration={60} onSeek={vi.fn()}
          onNext={vi.fn()} onPrevious={vi.fn()} volume={volume} onVolumeChange={onVolumeChange} playbackRate={1}
          onPlaybackRateChange={vi.fn()} isShuffle={false} onToggleShuffle={vi.fn()} repeatMode="none" onToggleRepeat={vi.fn()}
          isLiked={false} onToggleLike={vi.fn()} />
      </I18nProvider>,
    ));
    const muteButton = () => [...container.querySelectorAll('button')].find(b => b.querySelector('.lucide-volume-2, .lucide-volume-x'))!;
    render(0.35);
    act(() => { muteButton().click(); });
    expect(onVolumeChange).toHaveBeenLastCalledWith(0);
    render(0);
    act(() => { muteButton().click(); });
    expect(onVolumeChange).toHaveBeenLastCalledWith(0.35);
  });
});

describe('the buttons of the full-screen player', () => {
  // Break: give the video button the arrows of the player bar's full-screen button again.
  it('shows a camera, named, for the video; the arrows stay for full screen alone', () => {
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const onOpenVideo = vi.fn();
    act(() => root.render(
      <I18nProvider>
        <Player onOpenVideo={onOpenVideo} onAddToPlaylist={() => {}} onAddToWorkspace={() => {}} onDelete={() => {}} onReusePrompt={() => {}} onUseAsReference={() => {}} onCoverSong={() => {}} currentSong={song} isPlaying={false} onTogglePlay={vi.fn()} currentTime={0} duration={60} onSeek={vi.fn()}
          onNext={vi.fn()} onPrevious={vi.fn()} volume={0.5} onVolumeChange={vi.fn()} playbackRate={1}
          onPlaybackRateChange={vi.fn()} isShuffle={false} onToggleShuffle={vi.fn()} repeatMode="none" onToggleRepeat={vi.fn()}
          isLiked={false} onToggleLike={vi.fn()} />
      </I18nProvider>,
    ));
    act(() => { container.querySelector('.lucide-maximize-2')!.closest('button')!.click(); });
    expect(container.querySelector('.lucide-maximize-2')).toBeNull();
    expect(onOpenVideo).not.toHaveBeenCalled();
    const video = container.querySelector('.lucide-video')!.closest('button')!;
    expect(video.title).toBe('Create Video');
    act(() => { video.click(); });
    expect(onOpenVideo).toHaveBeenCalledTimes(1);
    act(() => root.unmount()); container.remove();
  });
});
