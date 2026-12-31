// "Add an instrument" in the Studio: a Lego generation followed until its track is ready. Like the job polling of the
// Create tab, a failed poll (the server restarting) does not end it; it is given up after many failures in a row or after
// 45 minutes, and its polling stops when the Studio's host unmounts. Given up, it is cancelled on the server too: it
// would otherwise go on running on the card for nobody.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useStudioLinks, INSTRUMENT_POLL_FAILURES_MAX, INSTRUMENT_MAX_MS } from './useStudioLinks';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let reply: 'unreachable' | Record<string, unknown> = { status: 'running', progress: 10 };
let statusCalls = 0;
let cancels: string[] = [];
let links: ReturnType<typeof useStudioLinks>;
let root: Root;

const Host = () => { links = useStudioLinks({ token: 'tok', refreshSongsList: async () => true, setCurrentView: () => {} }); return null; };
const REQ = { song: { id: 's1', title: 'Song', duration: '2:00', audioUrl: '/audio/s1.mp3' }, trackName: 'drums', model: 'acestep-v15-xl-base-bf16', style: 'drums', guidance: 7 } as any;
const tick = async (n = 1) => { for (let i = 0; i < n; i++) await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); };

beforeEach(async () => {
  vi.useFakeTimers();
  reply = { status: 'running', progress: 10 };
  statusCalls = 0;
  cancels = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('/api/generate/cancel/') && init?.method === 'POST') { cancels.push(url); return json({ success: true }); }
    if (url === '/api/generate/models') return json({ models: [{ name: 'acestep-v15-xl-base-bf16', is_active: true }] }); // Lego's model already loaded
    if (url === '/api/generate' && init?.method === 'POST') return json({ jobId: 'job7', status: 'queued' });
    if (url.startsWith('/api/generate/status/')) {
      statusCalls += 1;
      if (reply === 'unreachable') throw new TypeError('Failed to fetch');
      return json(reply);
    }
    return json({});
  }));
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Host />); });
});
afterEach(() => { try { act(() => root.unmount()); } catch { /* already */ } vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('generateStudioInstrument', () => {
  it('a few polls without answer do not end it: the track comes when the server answers again', async () => {
    const done = links.generateStudioInstrument(REQ);
    await tick();
    reply = 'unreachable';
    await tick(3);
    reply = { status: 'succeeded', progress: 100, result: { audioUrls: ['/audio/new.flac'] } };
    await tick();
    await expect(done).resolves.toEqual(['/audio/new.flac']);
  });

  it('names the song like the track of the editor, not by the name the engine uses', async () => {
    const done = links.generateStudioInstrument({ ...REQ, trackTitle: 'Batterie' });
    await tick();
    const asked = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(([url]) => url === '/api/generate')!;
    expect(JSON.parse(asked[1].body)).toMatchObject({ title: 'Song - Batterie', trackName: 'drums' });
    reply = { status: 'succeeded', progress: 100, result: { audioUrls: ['/audio/new.flac'] } };
    await tick();
    await done;
  });

  it('is given up after many failed polls in a row', async () => {
    const done = links.generateStudioInstrument(REQ);
    const caught = done.catch(e => e);
    await tick();
    reply = 'unreachable';
    await tick(INSTRUMENT_POLL_FAILURES_MAX + 1);
    expect(await caught).toBeInstanceOf(Error);
  });

  it('is given up after 45 minutes without an end', async () => {
    expect(INSTRUMENT_MAX_MS).toBe(45 * 60 * 1000);
    const done = links.generateStudioInstrument(REQ);
    const caught = done.catch(e => e);
    await act(async () => { await vi.advanceTimersByTimeAsync(INSTRUMENT_MAX_MS + 4000); });
    expect(await caught).toBeInstanceOf(Error);
    expect(cancels).toEqual(['/api/generate/cancel/job7']); // given up here: stopped on the card too
  });

  it("stops polling when the Studio's host unmounts", async () => {
    const done = links.generateStudioInstrument(REQ);
    const caught = done.catch(e => e);
    await tick(2);
    act(() => root.unmount());
    const before = statusCalls;
    await tick(5);
    expect(statusCalls).toBe(before);
    expect(await caught).toBeInstanceOf(Error);
    expect(cancels).toEqual(['/api/generate/cancel/job7']); // the Studio closed: the generation is stopped too
  });
});
