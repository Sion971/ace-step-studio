// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { songsApi } from '../services/api';
import { SongList } from './SongList';
import type { Song } from '../types';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const song = (title: string) => ({
  id: 's1', title, userId: 'u1', style: 'pop', lyrics: '', coverUrl: '', duration: '1:00', createdAt: new Date(), tags: [],
  audioUrl: '/a.mp3', isPublic: true,
}) as unknown as Song;

describe('a song title renamed elsewhere', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

  const render = (s: Song) => act(() => root.render(
    <I18nProvider>
      <SongList songs={[s]} currentSong={null} selectedSong={null} likedSongIds={new Set()} isPlaying={false}
        onPlay={vi.fn()} onSelect={vi.fn()} onToggleLike={vi.fn()} onAddToPlaylist={vi.fn()} onDelete={vi.fn()}
          onAddToWorkspace={vi.fn()} onOpenVideo={vi.fn()} onReusePrompt={vi.fn()} onUseAsReference={vi.fn()} onCoverSong={vi.fn()} onUseUploadAsReference={vi.fn()} onCoverUpload={vi.fn()} />
    </I18nProvider>,
  ));

  // Break: open the list's title editor without taking the current title (setIsEditingTitle(true) alone).
  it('opens the list editor on the new title, and leaving it does not bring the old one back', async () => {
    const update = vi.spyOn(songsApi, 'updateSong').mockResolvedValue({ song: song('Old') } as never);
    render(song('Old'));
    render(song('New')); // renamed in the side panel
    const title = [...container.querySelectorAll('h3')].find(h => h.textContent === 'New')!;
    act(() => { title.click(); });
    const input = container.querySelector<HTMLInputElement>('input[class*="border-pink-500"]')!;
    expect(input.value).toBe('New');
    await act(async () => { input.blur(); });
    expect(update).not.toHaveBeenCalled();
  });
});
