// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { LibraryView } from './LibraryView';

// The view only reads the signed-in user from the auth context: nobody is signed in here.
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the tabs of the library', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const render = () => act(() => root.render(
    <I18nProvider>
      <LibraryView
        allSongs={[]} likedSongs={[]} playlists={[]} workspaces={[]} referenceTracks={[]} onDeleteWorkspace={vi.fn()}
        onPlaySong={vi.fn()} onCreatePlaylist={vi.fn()} onCreateWorkspace={vi.fn()} onSelectPlaylist={vi.fn()} onSelectWorkspace={vi.fn()} onAddToPlaylist={vi.fn()} onAddToWorkspace={vi.fn()}
        onCoverSong={vi.fn()} onUseAsReference={vi.fn()} onOpenVideo={vi.fn()} onReusePrompt={vi.fn()} onDeleteSong={vi.fn()} onDeleteReferenceTrack={vi.fn()} onSongsRestored={vi.fn()} player={{ isPlaying: false, volume: 1, pause: vi.fn() }}
      />
    </I18nProvider>,
  ));

  it('stay at the top of the scrolling area, over the list, with an opaque background', () => {
    render();
    const bar = container.querySelector<HTMLElement>('[data-library-tabs]')!;
    expect(bar).not.toBeNull();
    const classes = bar.className.split(/\s+/);
    // -top-6 / lg:-top-10 cancel the padding of the scrolling area (p-6 / lg:p-10): a sticky offset is counted from its content box.
    for (const c of ['sticky', '-top-6', 'lg:-top-10', 'z-20', 'pb-4', 'bg-white', 'dark:bg-black']) expect(classes, c).toContain(c);
    expect(bar.closest('.overflow-y-auto')).not.toBeNull();
  });

  it('keep the title of the page with them, so it does not scroll away', () => {
    render();
    const bar = container.querySelector<HTMLElement>('[data-library-tabs]')!;
    expect(bar.querySelector('h1')).not.toBeNull();
    expect(bar.querySelector('h1')!.textContent!.trim().length).toBeGreaterThan(0);
  });

  it('slide in their own row on a phone, instead of the page', () => {
    render();
    const tabs = [...container.querySelectorAll<HTMLElement>('[data-library-tabs] button')];
    expect(tabs[0].parentElement!.className).toContain('overflow-x-auto');
    for (const tab of tabs) expect(tab.className).toContain('flex-shrink-0');
  });

  it('hold the six tabs, and come before the content', () => {
    render();
    const bar = container.querySelector<HTMLElement>('[data-library-tabs]')!;
    expect(bar.querySelectorAll('button').length).toBe(6);
    expect(bar.compareDocumentPosition(container.querySelector('.space-y-1')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

it('a workspace can be deleted from its card, without opening it', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const open = vi.fn();
  const remove = vi.fn();
  const workspace = { id: 'w1', name: 'Demos' } as never;
  act(() => root.render(
    <I18nProvider>
      <LibraryView
        allSongs={[]} likedSongs={[]} playlists={[]} workspaces={[workspace]} referenceTracks={[]} initialTab="workspaces" onDeleteWorkspace={remove}
        onPlaySong={vi.fn()} onCreatePlaylist={vi.fn()} onCreateWorkspace={vi.fn()} onSelectPlaylist={vi.fn()} onSelectWorkspace={open} onAddToPlaylist={vi.fn()} onAddToWorkspace={vi.fn()}
        onCoverSong={vi.fn()} onUseAsReference={vi.fn()} onOpenVideo={vi.fn()} onReusePrompt={vi.fn()} onDeleteSong={vi.fn()} onDeleteReferenceTrack={vi.fn()} onSongsRestored={vi.fn()} player={{ isPlaying: false, volume: 1, pause: vi.fn() }}
      />
    </I18nProvider>,
  ));
  act(() => { container.querySelector('.lucide-trash-2')!.closest('button')!.click(); });
  expect([remove.mock.calls, open.mock.calls]).toEqual([[[workspace]], []]);
  act(() => root.unmount());
});
