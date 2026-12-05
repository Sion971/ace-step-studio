// The generations hook on its own, for what the interface cannot reach today: Reset called on a job still being followed
// (the card only offers Reset once cancelled, when the job is no longer followed). The reset must stop that job's polling.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useGenerationJobs } from './useGenerationJobs';
import type { Song, GenerationParams } from '../types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let statusCalls = 0;
let jobs: ReturnType<typeof useGenerationJobs>;
let songs: Song[] = [];
const toasts: string[] = [];
let root: Root;

const Host = () => {
  const [list, setList] = React.useState<Song[]>([]);
  songs = list;
  jobs = useGenerationJobs({
    token: 'tok', isAuthenticated: true, user: { username: 'tester' }, t: (k) => k,
    setSongs: setList, setSelectedSong: () => {}, setShowRightSidebar: () => {}, setShowUsernameModal: () => {},
    setCurrentView: () => {}, setMobileShowList: () => {}, showToast: (m) => { toasts.push(m); },
    refreshSongsList: async () => true,
    activeWorkspaceIdRef: { current: undefined }, refreshWorkspaceSongIdsRef: { current: null },
    refreshActiveWorkspaceSongIdsRef: { current: null },
  });
  return null;
};

beforeEach(async () => {
  statusCalls = 0;
  toasts.length = 0;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/generate' && init?.method === 'POST') return json({ jobId: 'job1', status: 'queued' });
    if (url === '/api/generate/history') return json({ jobs: [] });
    if (url.startsWith('/api/generate/status/')) {
      statusCalls += 1;
      // After a reset the server marks the job failed; a polling that goes on would show it as an error every 2 s.
      return json({ status: 'failed', error: 'Reset by user' });
    }
    return json({ success: true });
  }));
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Host />); });
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('resetSingleJob on a job being followed', () => {
  it('stops its polling: no more status requests, no error every 2 s', async () => {
    await act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '' } as GenerationParams); });
    expect(songs.some(s => s.isGenerating)).toBe(true);
    await act(async () => { await jobs.resetSingleJob('job1'); });
    const before = statusCalls;
    for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(statusCalls).toBe(before);
    expect(toasts).toEqual([]);
  });
});
