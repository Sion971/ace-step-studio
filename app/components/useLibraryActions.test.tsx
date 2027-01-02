// The library actions on their own: a like that fails puts back the like count as well as the heart, and a new cover
// reaches every copy of the song shown, the player's included.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useLibraryActions } from './useLibraryActions';
import type { Playlist, Song } from '../types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const SONG = { id: 's1', title: 'Song', likeCount: 3, coverUrl: '/old.jpg' } as Song;
let state: { songs: Song[]; liked: Set<string>; selected: Song | null; current: Song | null };
let actions: ReturnType<typeof useLibraryActions>;
let likeFails = false;
let likedSongs: object[] | null = [];
let root: Root;
let confirm: { onConfirm: () => void } | null = null;
let queue: Song[] = [];
let playlists: Playlist[] = [];
let rereadWorkspaces = 0;
let toasts: string[] = [];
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
    token: 'tok', t: (k) => k, songs, setSongs, likedSongIds: liked, setLikedSongIds: setLiked, setPlaylists: (next) => { playlists = typeof next === 'function' ? next(playlists) : next; },
    setReferenceTracks: () => {}, selectedSong: selected, setSelectedSong: setSelected, selectedSongRef: { current: selected },
    currentSong: current, setCurrentSong: setCurrent, setIsPlaying: () => {}, setPlayQueue, audioRef: { current: audio },
    activeWorkspaceFilter: null, setActiveWorkspaceFilter: () => {}, setActiveWorkspaceSongIds: () => {},
    refreshWorkspaceSongIds: async () => { rereadWorkspaces++; }, refreshActiveWorkspaceSongIds: async () => {}, setCurrentView: () => {},
    setLibraryInitialTab: () => {}, setMobileShowList: () => {}, setSongForVideo: () => {}, setConfirmDialog: (d) => { confirm = d as typeof confirm; },
    showToast: (m) => { toasts.push(m); },
  });
  return null;
};

beforeEach(async () => {
  likeFails = false;
  likedSongs = [];
  playlists = [{ id: 'w1' }, { id: 'w2' }] as Playlist[];
  rereadWorkspaces = 0;
  toasts = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (String(input).endsWith('/like') && likeFails) throw new TypeError('Failed to fetch');
    if (String(input).includes('liked')) return new Response(JSON.stringify({ songs: likedSongs }), { status: likedSongs ? 200 : 500, headers: { 'Content-Type': 'application/json' } });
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

  it('has no heart: the server knows none for it', async () => {
    await act(async () => { await actions.toggleLike('upload_t1'); });
    expect(state.liked.size).toBe(0);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/like'))).toBe(false);
  });

  it('deleted, stops playing and leaves the panel and the queue', async () => {
    await act(async () => { setBoth(IMPORT); });
    await act(async () => { actions.handleDeleteReferenceTrack('t1'); });
    await act(async () => { await confirm!.onConfirm(); });
    expect([state.selected, state.current, queue.map((s) => s.id)]).toEqual([null, null, ['s1']]);
    expect(audio.pause).toHaveBeenCalled();
  });
});

describe('the list read again after a song', () => {
  it('keeps the liked songs of the others', async () => {
    likedSongs = [{ id: 'theirs', title: 'Theirs', created_at: '2026-11-01' }, { id: 'new', title: 'New', created_at: '2026-12-01' }];
    await act(async () => { await actions.refreshSongsList(); });
    expect(state.songs.map((s) => s.id)).toEqual(['new', 'theirs']);
    likedSongs = null; // not read: one's own are shown all the same
    await act(async () => { await actions.refreshSongsList(); });
    expect(state.songs.map((s) => s.id)).toContain('new');
  });
});

describe('a workspace deleted', () => {
  it('asks first, then leaves the list', async () => {
    await act(async () => { actions.handleDeleteWorkspace({ id: 'w1', name: 'Demos' } as never); });
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    await act(async () => { await confirm!.onConfirm(); });
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => url)).toEqual(['/api/playlists/w1']);
    expect([playlists.map((p) => p.id), rereadWorkspaces]).toEqual([['w2'], 1]);
  });

  it('is kept, and says why, when it still holds songs', async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ error: 'no', code: 'workspace_not_empty' }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
    await act(async () => { actions.handleDeleteWorkspace({ id: 'w1', name: 'Demos' } as never); });
    await act(async () => { await confirm!.onConfirm(); });
    expect([playlists.length, toasts]).toEqual([2, ['workspaceNotEmpty']]);
  });
});
