// The library actions on their own: a like that fails puts back the like count as well as the heart, and a new cover
// reaches every copy of the song shown, the player's included.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useLibraryActions } from './useLibraryActions';
import type { Song } from '../types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const SONG = { id: 's1', title: 'Song', likeCount: 3, coverUrl: '/old.jpg' } as Song;
let state: { songs: Song[]; liked: Set<string>; selected: Song | null; current: Song | null };
let actions: ReturnType<typeof useLibraryActions>;
let likeFails = false;
let root: Root;
let confirm: { onConfirm: () => void } | null = null;
let queue: Song[] = [];
const audio = { pause: vi.fn(), src: 'x' } as unknown as HTMLAudioElement;
let setBoth: (s: Song) => void;

const Host = () => {
  const [songs, setSongs] = React.useState<Song[]>([SONG]);
  const [liked, setLiked] = React.useState<Set<string>>(new Set());
  const [selected, setSelected] = React.useState<Song | null>(SONG);
  const [current, setCurrent] = React.useState<Song | null>(SONG);
  const [played, setPlayQueue] = React.useState<Song[]>([]);
  queue = played;
  setBoth = (s) => { setSelected(s); setCurrent(s); setPlayQueue([s, SONG]); };
  state = { songs, liked, selected, current };
  actions = useLibraryActions({
    token: 'tok', t: (k) => k, songs, setSongs, likedSongIds: liked, setLikedSongIds: setLiked, setPlaylists: () => {},
    setReferenceTracks: () => {}, selectedSong: selected, setSelectedSong: setSelected, selectedSongRef: { current: selected },
    currentSong: current, setCurrentSong: setCurrent, setIsPlaying: () => {}, setPlayQueue, audioRef: { current: audio },
    activeWorkspaceFilter: null, setActiveWorkspaceFilter: () => {}, setActiveWorkspaceSongIds: () => {},
    refreshWorkspaceSongIds: async () => {}, refreshActiveWorkspaceSongIds: async () => {}, setCurrentView: () => {},
    setLibraryInitialTab: () => {}, setMobileShowList: () => {}, setSongForVideo: () => {}, setConfirmDialog: (d) => { confirm = d as typeof confirm; },
    showToast: () => {},
  });
  return null;
};

beforeEach(async () => {
  likeFails = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (String(input).endsWith('/like') && likeFails) throw new TypeError('Failed to fetch');
    if (String(input).includes('/api/songs')) return new Response(JSON.stringify({ songs: [{ id: 'new', title: 'New', created_at: '2026-12-01' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ liked: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Host />); });
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('toggleLike that fails', () => {
  it('puts the heart and the like count back as they were, in the list and in the details', async () => {
    likeFails = true;
    await act(async () => { await actions.toggleLike('s1'); });
    expect(state.liked.has('s1')).toBe(false);
    expect(state.songs[0].likeCount).toBe(3);
    expect(state.selected?.likeCount).toBe(3);
  });
});

describe('applyCoverUpdate', () => {
  it('gives the new cover to the list, the details and the player', async () => {
    await act(async () => { actions.applyCoverUpdate('s1', '/new.jpg'); });
    expect(state.songs[0].coverUrl).toMatch(/^\/new\.jpg\?t=/);
    expect(state.selected?.coverUrl).toMatch(/^\/new\.jpg\?t=/);
    expect(state.current?.coverUrl).toMatch(/^\/new\.jpg\?t=/);
  });
});

describe('an import', () => {
  const IMPORT = { id: 'upload_t1', title: 'Import', audioUrl: '/audio/t1.mp3' } as Song;

  it('stays in the right panel when a song ends', async () => {
    await act(async () => { setBoth(IMPORT); });
    await act(async () => { await actions.refreshSongsList(); });
    expect(state.songs.map((s) => s.id)).toEqual(['new']);
    expect(state.selected?.id).toBe('upload_t1');
    await act(async () => { setBoth({ ...SONG, id: 'gone' }); }); // a song that is no longer there still leaves it
    await act(async () => { await actions.refreshSongsList(); });
    expect(state.selected?.id).toBe('new');
  });

  it('deleted, stops playing and leaves the panel and the queue', async () => {
    await act(async () => { setBoth(IMPORT); });
    await act(async () => { actions.handleDeleteReferenceTrack('t1'); });
    await act(async () => { await confirm!.onConfirm(); });
    expect([state.selected, state.current, queue.map((s) => s.id)]).toEqual([null, null, ['s1']]);
    expect(audio.pause).toHaveBeenCalled();
  });
});
