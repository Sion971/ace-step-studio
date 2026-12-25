// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { uploadToSong } from '../services/uploadSong';
import { SongList } from './SongList';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('an imported file that plays', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  // Break: draw an import as never current (isCurrent={false}, isPlaying={false}).
  it('shows as the one playing, as a created song does', () => {
    const track = { id: 't1', filename: 'demo.wav', audio_url: '/references/demo.wav', created_at: '2026-12-01' };
    act(() => root.render(
      <I18nProvider>
        <SongList songs={[]} referenceTracks={[track] as never} currentSong={uploadToSong(track as never)} selectedSong={null}
          likedSongIds={new Set()} isPlaying onPlay={vi.fn()} onSelect={vi.fn()} onToggleLike={vi.fn()} onAddToPlaylist={vi.fn()} onDelete={vi.fn()}
          onAddToWorkspace={vi.fn()} onOpenVideo={vi.fn()} onReusePrompt={vi.fn()} onUseAsReference={vi.fn()} onCoverSong={vi.fn()} onUseUploadAsReference={vi.fn()} onCoverUpload={vi.fn()} />
      </I18nProvider>,
    ));
    expect(container.querySelector('.lucide-pause')).not.toBeNull();
    expect(container.querySelector('h3')!.className).toContain('text-pink-600');
  });
});
