// @vitest-environment happy-dom
// A song cancelled before the server knows it: while it waits its turn, while its lyrics are written, one card of a batch or all of
// them. The two hooks of the Create button together, for the two that can write the lyrics: OpenRouter and the local model.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Writing { signal?: AbortSignal; answer: (caption: string) => void }
const writings = vi.hoisted(() => [] as Writing[]);
const write = vi.hoisted(() => (signal?: AbortSignal) => new Promise((resolve, reject) => {
  writings.push({ signal, answer: (caption) => resolve({ caption, lyrics: 'la la', style: caption }) });
  signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
}));
vi.mock('../services/llm/openrouter', () => ({
  OpenRouterProvider: class { generate(_what: unknown, { signal }: { signal: AbortSignal }) { return write(signal); } },
}));

import { generateApi } from '../services/api';
import type { GenerationParams, Song } from '../types';
import { useGenerateClick } from './useGenerateClick';
import { useGenerationJobs } from './useGenerationJobs';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let jobs: ReturnType<typeof useGenerationJobs>;
let create: () => Promise<void>;
let songs: Song[] = [];
let options = { writer: 'openrouter', bulkCount: 1 };
let sent: string[] = [];
let ended = new Set<string>();
let asked: string[] = [];
/** The server's answer to a song sent, kept back by a test. */
let hold: Promise<void> | null = null;
let root: Root;

const Host = () => {
  const [list, setList] = React.useState<Song[]>([]);
  songs = list;
  jobs = useGenerationJobs({
    token: 'tok', isAuthenticated: true, user: null, t: (k) => k, setSongs: setList, setSelectedSong: () => {}, setShowRightSidebar: () => {},
    setShowUsernameModal: () => {}, setCurrentView: () => {}, setMobileShowList: () => {}, showToast: () => {}, refreshSongsList: async () => true,
    activeWorkspaceIdRef: { current: undefined }, refreshWorkspaceSongIdsRef: { current: null }, refreshActiveWorkspaceSongIdsRef: { current: null },
  });
  create = useGenerateClick({
    ...jobs, blocked: false, preflightWillRun: options.writer === 'openrouter', localPreflightWillRun: options.writer === 'local',
    payloadValidWithoutDraft: true, token: 'tok', bulkCount: options.bulkCount, setBulkCount: () => {}, randomSeed: true, seed: -1, title: '',
    style: 'typed style', lyrics: '', songDescription: 'rain', selectedModel: 'turbo', vocalLanguage: 'fr', instrumental: false, duration: -1, bpm: 0, keyScale: '', timeSignature: '',
    thinking: false, lmTemperature: 1, lmTopK: 0, lmTopP: 1, setLastOpenRouterModelId: () => {},
    prepareRequest: () => (job) => ({ customMode: true, style: 's', lyrics: '', title: `song ${job.index}`, _tempId: job.tempId }) as GenerationParams,
    onGenerate: jobs.handleGenerate,
  }).handleGenerate;
  return null;
};
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await vi.advanceTimersByTimeAsync(5); });
const click = async () => { act(() => { void create(); }); await flush(); };
/** The cards, first clicked first (a new one goes on top of the list; those of a batch too). */
const cards = () => [...songs].reverse();
const cancel = async (card: Song) => { await act(async () => { await jobs.cancelGeneration(card.jobId ?? card.id); }); await flush(); };
const endJob = async (id: string) => { ended.add(id); await act(async () => { await vi.advanceTimersByTimeAsync(2100); }); await flush(); };

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  writings.length = 0; sent = []; ended = new Set(); asked = []; hold = null;
  vi.spyOn(generateApi, 'createSample').mockImplementation(() => write() as never);
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    if (url === '/api/generate') {
      sent.push(JSON.parse(String(init!.body)).title);
      const jobId = `job${sent.length}`;
      if (hold) await hold;
      return json({ jobId, status: 'queued' });
    }
    asked.push(url);
    if (url === '/api/generate/history') return json({ jobs: [] });
    if (url.startsWith('/api/generate/status/')) return json(ended.has(url.split('/').pop()!) ? { status: 'failed', error: 'x' } : { status: 'running' });
    return json({});
  }));
  root = createRoot(document.createElement('div'));
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each(['openrouter', 'local'])('lyrics written by %s', (writer) => {
  const start = async (bulkCount = 1) => { options = { writer, bulkCount }; await act(async () => { root.render(<Host />); }); await flush(); };

  it('cancelled while they are written: nothing is sent, and the next click works', async () => {
    await start();
    await click();
    expect(writings).toHaveLength(1);
    await cancel(cards()[0]);
    expect(sent).toEqual([]);
    expect(cards()[0]).toMatchObject({ isGenerating: false, stage: 'cancelled' });
    expect(jobs.pendingClickCount).toBe(0);
    await click();
    expect(writings).toHaveLength(2);
    writings[1].answer('b');
    await flush();
    expect(sent).toEqual(['song 0']);
    expect(jobs.pendingClickCount).toBe(0);
  });

  it('cancelled while it waits behind another song: nothing is written nor sent, and the one behind has its turn', async () => {
    await start();
    await click();
    writings[0].answer('a');
    await flush();
    await click();
    await click();
    expect([sent.length, writings.length, jobs.pendingClickCount]).toEqual([1, 1, 2]);
    await cancel(cards()[1]);
    expect(cards()[1].stage).toBe('cancelled');
    await endJob('job1');
    expect(writings).toHaveLength(2); // of the third click
    expect(jobs.pendingClickCount).toBe(1);
    writings[1].answer('c');
    await flush();
    expect(sent).toHaveLength(2);
    expect(jobs.pendingClickCount).toBe(0);
  });

  it('Cancel all: no song leaves afterwards, unseen', async () => {
    await start();
    await click();
    writings[0].answer('a');
    await flush();
    await click();
    await act(async () => { await jobs.resetGeneration(); });
    await flush();
    expect(songs).toEqual([]);
    writings[1]?.answer('b');
    await flush();
    expect(sent).toHaveLength(1);
    expect(jobs.pendingClickCount).toBe(0);
  });

  it('a batch: only the card cancelled is left out', async () => {
    await start(3);
    await click();
    await cancel(cards()[2]);
    expect(cards()[2].stage).toBe('cancelled');
    expect(jobs.pendingClickCount).toBe(2);
    writings[0].answer('a');
    await flush();
    expect(sent).toEqual(['song 0', 'song 1']);
    expect(cards().map((s) => s.jobId)).toEqual(['job1', 'job2', undefined]);
    expect(jobs.pendingClickCount).toBe(0);
  });

  it('a batch: the first cancelled does not take the others with it; all of them stop the writing', async () => {
    await start(3);
    await click();
    await cancel(cards()[0]);
    await cancel(cards()[1]);
    if (writer === 'openrouter') expect(writings[0].signal!.aborted).toBe(false);
    await cancel(cards()[2]);
    if (writer === 'openrouter') expect(writings[0].signal!.aborted).toBe(true);
    await flush();
    expect(sent).toEqual([]);
    expect(jobs.pendingClickCount).toBe(0);
  });

  it('too long to write is not a cancel: the song is made without them', async () => {
    await start();
    await click();
    await act(async () => { await vi.advanceTimersByTimeAsync(181_000); });
    await flush();
    expect(sent).toEqual(['song 0']);
  });

  it('the cross of a card that waits gives its place back too', async () => {
    await start();
    await click();
    await act(async () => { await jobs.resetSingleJob(cards()[0].id); });
    await flush();
    expect([songs, sent, jobs.pendingClickCount]).toEqual([[], [], 0]);
  });
});

describe('cancelled while it is being sent', () => {
  let answer: () => void;
  const start = async (bulkCount: number) => {
    options = { writer: 'none', bulkCount };
    hold = new Promise((resolve) => { answer = resolve; });
    await act(async () => { root.render(<Host />); });
    await flush();
    await click();
    expect(sent).toEqual(['song 0']);
  };

  it('the server is asked to stop the job as soon as it is known, and the page does not follow it', async () => {
    await start(1);
    await cancel(cards()[0]);
    answer();
    await flush();
    expect(asked).toContain('/api/generate/cancel/job1');
    expect(cards()[0].stage).toBe('cancelled');
    expect([jobs.activeJobCount, jobs.pendingClickCount, jobs.isGenerating]).toEqual([0, 0, false]);
  });

  it('a batch: those not sent yet can be cancelled one by one', async () => {
    await start(3);
    await cancel(cards()[1]);
    answer();
    await flush();
    expect(sent).toEqual(['song 0', 'song 2']);
    expect([jobs.activeJobCount, jobs.pendingClickCount]).toEqual([2, 0]);
  });

  it('Cancel all: the rest of the batch does not leave, and the one on its way is stopped', async () => {
    await start(3);
    await act(async () => { await jobs.resetGeneration(); });
    answer();
    await flush();
    expect(sent).toEqual(['song 0']);
    expect(asked).toContain('/api/generate/cancel/job1');
    expect(songs).toEqual([]);
    expect([jobs.activeJobCount, jobs.pendingClickCount]).toEqual([0, 0]);
  });
});
