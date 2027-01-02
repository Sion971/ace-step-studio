// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { uploadToSong } from '../services/uploadSong';
import { Player } from './Player';
import { RightSidebar } from './RightSidebar';
import { SongDropdownMenu } from './SongDropdownMenu';
import { en } from '../i18n/en';
import type { Song } from '../types';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));
vi.mock('../context/ResponsiveContext', () => ({ useResponsive: () => ({ isMobile: false }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// An import has no page, no heart and no link: its title led to "song not found", its heart went out again, its link was dead.
const IMPORT = uploadToSong({ id: 't1', filename: 'demo.mp3', audio_url: '/audio/t1.mp3' });
const SONG = { ...IMPORT, id: 's1', title: 'demo', userId: 'u1' } as Song;
const nothing = () => {};
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const show = (node: React.ReactNode) => act(() => root.render(<I18nProvider>{node}</I18nProvider>));
const title = () => [...container.querySelectorAll<HTMLElement>('h2, h4')].find((h) => h.textContent === 'demo')!;
const has = (icon: string) => container.querySelector(icon) !== null;

describe.each([['a song', SONG, true], ['an import', IMPORT, false]] as const)('%s', (_name, song, isSong) => {
  it('in the details', () => {
    const go = vi.fn();
    show(<RightSidebar song={song} onNavigateToSong={go} onToggleLike={nothing} onOpenVideo={nothing} onAddToPlaylist={nothing} onAddToWorkspace={nothing} onDelete={nothing} onReuse={nothing} onUseAsReference={nothing} onCoverSong={nothing} />);
    act(() => title().click());
    expect([go.mock.calls.length > 0, has('.lucide-heart'), has('.lucide-share-2')]).toEqual([isSong, isSong, isSong]);
  });

  it('in the player, small then full screen', () => {
    const go = vi.fn();
    show(<Player currentSong={song} onNavigateToSong={go} onOpenVideo={nothing} onAddToPlaylist={nothing} onAddToWorkspace={nothing} onDelete={nothing} onReusePrompt={nothing} onUseAsReference={nothing}
      onCoverSong={nothing} isPlaying={false} onTogglePlay={nothing} currentTime={0} duration={60} onSeek={nothing} onNext={nothing} onPrevious={nothing} volume={1} onVolumeChange={nothing} playbackRate={1}
      onPlaybackRateChange={nothing} isShuffle={false} onToggleShuffle={nothing} repeatMode="none" onToggleRepeat={nothing} isLiked={false} onToggleLike={nothing} />);
    act(() => title().click());
    expect([go.mock.calls.length, has('.lucide-heart')]).toEqual([isSong ? 1 : 0, isSong]);
    act(() => { container.querySelector('.lucide-maximize-2')!.closest('button')!.click(); });
    expect(has('.lucide-heart')).toBe(isSong);
    act(() => title().click());
    expect(go.mock.calls.length).toBe(isSong ? 2 : 0);
  });

  it('in its menu', () => {
    show(<SongDropdownMenu song={song} isOpen onClose={nothing} onCreateVideo={nothing} onReusePrompt={null} onAddToPlaylist={nothing} onAddToWorkspace={nothing} onShare={nothing} onDelete={null} onUseAsReference={nothing} onCoverSong={nothing} />);
    expect(container.textContent!.includes(en.share)).toBe(isSong);
  });
});
