// The generations hook on its own, for what the interface cannot reach today: Reset called on a job still being followed
// (the card only offers Reset once cancelled, when the job is no longer followed). The reset must stop that job's polling.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JOB_POLL_FAILURES_MAX, useGenerationJobs } from './useGenerationJobs';
import { JOB_FAILURE } from '../shared/job-failures';
import type { Song, GenerationParams } from '../types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let statusCalls = 0;
let reloads = 0;
let jobs: ReturnType<typeof useGenerationJobs>;
let songs: Song[] = [];
let selected: Song | null = null;
let select: (song: Song | null) => void;
const toasts: string[] = [];
let root: Root;

let lang = 'en';
/** How the server answers a cancel; a promise that waits holds it. */
let stopAnswer: () => Response | Promise<Response>;
let failAs: Record<string, unknown> = { status: 'failed', error: 'Reset by user' };
const Host = () => {
  const [list, setList] = React.useState<Song[]>([]);
  songs = list;
  const [shown, setShown] = React.useState<Song | null>(null);
  selected = shown;
  select = setShown;
  jobs = useGenerationJobs({
    token: 'tok', isAuthenticated: true, user: { username: 'tester' }, t: ((l) => (k) => `${l}:${k}`)(lang), // like the provider: each t knows only the language it was made for
    setSongs: setList, setSelectedSong: setShown, setShowRightSidebar: () => {}, setShowUsernameModal: () => {},
    setCurrentView: () => {}, setMobileShowList: () => {}, showToast: (m) => { toasts.push(m); },
    refreshSongsList: async () => { reloads += 1; return true; },
    activeWorkspaceIdRef: { current: undefined }, refreshWorkspaceSongIdsRef: { current: null },
    refreshActiveWorkspaceSongIdsRef: { current: null },
  });
  return null;
};

beforeEach(async () => {
  lang = 'en';
  failAs = { status: 'failed', error: 'Reset by user' };
  statusCalls = 0;
  stopAnswer = () => json({ success: true });
  toasts.length = 0;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/generate' && init?.method === 'POST') return json({ jobId: 'job1', status: 'queued' });
    if (url === '/api/generate/history') return json({ jobs: [] });
    if (url.startsWith('/api/generate/status/')) {
      statusCalls += 1;
      // After a reset the server marks the job failed; a polling that goes on would show it as an error every 2 s.
      return json(failAs);
    }
    if (/\/api\/generate\/(cancel|reset)/.test(url)) return stopAnswer();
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

describe('Cancel, then Reset, on a card', () => {
  it('asks the server to stop the job, then takes the card away', async () => {
    failAs = { status: 'running', progress: 10 };
    await act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '' } as GenerationParams); });
    // What the list sends for both buttons: the job's id, not the card's
    await act(async () => { await jobs.cancelGeneration(songs[0].jobId!); });
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === '/api/generate/cancel/job1')).toBe(true);
    expect(songs.map(s => s.stage)).toEqual(['cancelled']);
    await act(async () => { await jobs.resetSingleJob(songs[0].jobId!); });
    expect(songs).toEqual([]);
  });
});

describe('a job followed across a language change', () => {
  it('says that it failed in the language chosen since it started', async () => {
    failAs = { status: 'running', progress: 10 };
    await act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '' } as GenerationParams); });
    lang = 'fr';
    await act(async () => { root.render(<Host />); }); // the language changed: a new t
    failAs = { status: 'failed', error: 'boom' };
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(toasts).toEqual(['fr:generationFailed boom']);
  });
});

it('says it when the card made fewer songs than asked', async () => {
  failAs = { status: 'succeeded', result: { audioUrls: [], asked: 4, made: 1 } };
  await act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '' } as GenerationParams); });
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(toasts).toEqual(['en:fewerSongsMade']);
});

describe('a cancel the server did not hear', () => {
  const make = (title: string) => act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '', title } as GenerationParams); });
  const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(2000); });

  it('one song: it goes on, and so does its card; a second cancel works', async () => {
    failAs = { status: 'running', progress: 10 };
    await make('a');
    stopAnswer = () => { throw new TypeError('Failed to fetch'); };
    await act(async () => { await jobs.cancelGeneration('job1'); });
    expect(toasts).toEqual(['en:cancelNotHeard']);
    expect([songs[0].isGenerating, songs[0].stage === 'cancelled', jobs.activeJobCount]).toEqual([true, false, 1]);
    const before = statusCalls;
    await poll();
    expect(statusCalls).toBe(before + 1);
    stopAnswer = () => json({ cancelled: true });
    await act(async () => { await jobs.cancelGeneration('job1'); });
    expect([songs[0].stage, jobs.activeJobCount, jobs.isGenerating]).toEqual(['cancelled', 0, false]);
  });

  it('all: the cards stay, to try again', async () => {
    failAs = { status: 'running', progress: 10 };
    await make('a');
    stopAnswer = () => new Response('{"error":"Failed to reset"}', { status: 500 });
    await act(async () => { await jobs.resetGeneration(); });
    expect(toasts).toEqual(['en:cancelNotHeard']);
    expect([songs.length, jobs.activeJobCount, jobs.isGenerating]).toEqual([1, 1, true]);
    stopAnswer = () => json({ reset: true });
    await act(async () => { await jobs.resetGeneration(); });
    expect([songs.length, jobs.activeJobCount, jobs.isGenerating]).toEqual([0, 0, false]);
  });

  it.each(['cancelGeneration', 'resetGeneration'] as const)('%s: a status read while the server stops the song is no failure', async (action) => {
    failAs = { status: 'running', progress: 10 };
    await make('a');
    let release: (r: Response) => void = () => {};
    stopAnswer = () => new Promise<Response>((resolve) => { release = resolve; });
    let asked: Promise<void> = Promise.resolve();
    await act(async () => { asked = jobs[action]('job1'); });
    failAs = { status: 'failed', error: 'Cancelled by user' };
    await poll();
    release(json({ cancelled: true }));
    await act(async () => { await asked; });
    expect(toasts).toEqual([]);
    expect(jobs.activeJobCount).toBe(0);
  });
});

it('Reset on one card stops its song, not the others', async () => {
  failAs = { status: 'running', progress: 10 };
  await act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '' } as GenerationParams); });
  await act(async () => { await jobs.resetSingleJob('job1'); });
  const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
  expect(asked).toContain('/api/generate/cancel/job1');
  expect(asked).not.toContain('/api/generate/reset');
});

describe('the AI cover, made after the song', () => {
  const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  const song = async () => {
    failAs = { status: 'succeeded', result: { audioUrls: [] }, coverPending: true };
    await act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '' } as GenerationParams); });
    await tick();
    reloads = 0;
  };
  const cut = () => { failAs = new Proxy({}, { ownKeys: () => { throw new TypeError('Failed to fetch'); } }); };

  it('shows by itself after a short cut', async () => {
    await song();
    cut();
    for (let i = 0; i < 5; i++) await tick();
    failAs = { status: 'succeeded', result: { audioUrls: [] }, coverPending: false };
    await tick();
    expect(reloads).toBe(1);
    const before = statusCalls;
    await tick();
    expect(statusCalls).toBe(before); // no longer asked for
  });

  it('is given up when the server stays away', async () => {
    await song();
    cut();
    for (let i = 0; i < JOB_POLL_FAILURES_MAX; i++) await tick();
    const before = statusCalls;
    await tick();
    expect([statusCalls, reloads]).toEqual([before, 0]);
  });
});

describe('a card that goes away without a song', () => {
  const make = (title: string) => act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '', title } as GenerationParams); });
  const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(2000); });

  it('leaves the details and the player with it: failed', async () => {
    await make('a');
    expect(selected?.title).toBe('a');
    failAs = { status: 'failed', error: 'boom' };
    await poll();
    expect([songs, selected]).toEqual([[], null]);
  });

  it('cancel all, with a song being made or one that waits', async () => {
    failAs = { status: 'running', progress: 10 };
    await make('a');
    await act(async () => { await jobs.resetGeneration(); });
    expect([songs, selected]).toEqual([[], null]);
    await act(async () => { jobs.createTempSongForClick('waits'); });
    await act(async () => { select(songs[0]); });
    await act(async () => { await jobs.resetGeneration(); });
    expect([songs, selected]).toEqual([[], null]);
  });

  it('cancel, then reset', async () => {
    failAs = { status: 'running', progress: 10 };
    await make('a');
    await act(async () => { await jobs.cancelGeneration('job1'); });
    expect(selected?.title).toBe('a');
    await act(async () => { await jobs.resetSingleJob('job1'); });
    expect([songs, selected]).toEqual([[], null]);
  });

  it('refused by the server, or its lyrics not written', async () => {
    vi.mocked(fetch).mockImplementation(async () => { throw new TypeError('Failed to fetch'); });
    await make('a');
    expect([songs, selected]).toEqual([[], null]);
    let id = '';
    await act(async () => { id = jobs.createTempSongForClick('b'); });
    await act(async () => { select(songs[0]); });
    await act(async () => { jobs.removeTempSongForClick(id); });
    expect([songs, selected]).toEqual([[], null]);
  });

  it('but another song chosen meanwhile stays', async () => {
    await make('a');
    const other = { id: 's9', title: 'other' } as Song;
    await act(async () => { select(other); });
    await act(async () => { await jobs.resetGeneration(); });
    expect(selected).toBe(other);
  });

  it('and a finished one stays until the list, read again, puts the real song in its place', async () => {
    failAs = { status: 'succeeded', result: { audioUrls: ['/audio/a.mp3'] } };
    await make('a');
    await poll();
    expect(songs).toEqual([]);
    expect(selected?.title).toBe('a');
  });
});

describe('what is said of a failed song', () => {
  const said = async (error: string) => {
    toasts.length = 0;
    failAs = { status: 'failed', error };
    await act(async () => { await jobs.handleGenerate({ customMode: true, style: 'pop', lyrics: '' } as GenerationParams); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    return toasts;
  };
  it('in the language of the page, for the reasons the Studio gives', async () => {
    expect(await said(JOB_FAILURE.studioStopped)).toEqual(['en:generationFailed en:songStudioStopped']);
    expect(await said('Generation timed out after 600 seconds. This is a time limit, not…')).toEqual(['en:generationFailed en:songTimedOut']);
    expect(await said(JOB_FAILURE.cancelled)).toEqual(['en:songCancelled']);
    expect(await said('')).toEqual(['en:generationFailed']);
  });
});
