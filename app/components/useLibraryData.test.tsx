// Two workspaces opened in a row, faster than the server answers: the songs shown are those of the last one opened,
// whatever order the answers come in. The answer for the first workspace is held back here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useLibraryData } from './useLibraryData';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let lib: ReturnType<typeof useLibraryData>;
let releaseA: () => void = () => {};
let root: Root;

const Host = () => { lib = useLibraryData({ token: 'tok', isAuthenticated: true, currentView: 'create' }); return null; };

beforeEach(async () => {
  const heldA = new Promise<void>(r => { releaseA = r; });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input);
    if (url === '/api/playlists/wA') { await heldA; return json({ playlist: { id: 'wA' }, songs: [{ id: 'a1' }] }); }
    if (url === '/api/playlists/wB') return json({ playlist: { id: 'wB' }, songs: [{ id: 'b1' }] });
    if (url.startsWith('/api/playlists')) return json({ playlists: [], songIds: [] });
    return json({ songs: [], tracks: [] });
  }));
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Host />); });
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

describe('refreshActiveWorkspaceSongIds', () => {
  it('keeps the songs of the last workspace asked for when an earlier answer arrives after it', async () => {
    let first: Promise<void>;
    await act(async () => {
      first = lib.refreshActiveWorkspaceSongIds('wA'); // held
      await lib.refreshActiveWorkspaceSongIds('wB');
    });
    expect([...(lib.activeWorkspaceSongIds || [])]).toEqual(['b1']);
    await act(async () => { releaseA(); await first; });
    expect([...(lib.activeWorkspaceSongIds || [])]).toEqual(['b1']);
  });
});
