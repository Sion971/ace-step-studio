// Safety net for the split of App.tsx: the whole App rendered (auth, pages loaded on demand, player, generations,
// library) with the server answered by a fetch double. Each case was made to fail by breaking App.tsx on purpose before
// the split; the break is named on the case. See docs/superpowers/plans/2026-12-04-app-split.md.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The whole App, real pages and a real-time wait for the engine's first answer (2 s): longer than the default 5 s.
vi.setConfig({ testTimeout: 30_000 });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
// The News page cannot load here (as when the server restarts while it is fetched): case E1. No other case opens it.
vi.mock('./components/NewsPage', () => { throw new TypeError('Failed to fetch dynamically imported module'); });

import App from './App';
import { AuthProvider } from './context/AuthContext';
import { ResponsiveProvider } from './context/ResponsiveContext';
import { en } from './i18n/en';

const USER = { id: 'u1', username: 'tester' };
const song = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id, title, user_id: 'u1', creator: 'tester', audio_url: `/audio/${id}.mp3`, duration: 120, is_public: true,
  created_at: `2026-12-0${id.slice(1)}T10:00:00Z`, style: 'pop', lyrics: '', tags: [], ...extra,
});

/** What the server answers; a case changes it between two steps. */
let server: {
  songs: any[];
  liked: any[];
  playlists: any[];
  history: any[];
  jobs: Record<string, any>; // a job's status, or 'unreachable' / 'hang'
  generateReply: any;
  lm: string;
  songsFailures: number; // the next song-list reads that fail (a server cut)
  authHeldUntil: string | null; // sign-in answers only once this URL has been asked (a reload, signing in still going)
};
let calls: { method: string; url: string; body?: any }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A stand-in for the browser's audio element: records play/pause and can end a song. */
class FakeAudio extends EventTarget {
  static last: FakeAudio | null = null;
  src = ''; volume = 1; playbackRate = 1; currentTime = 0; duration = 120; paused = true; error: any = null;
  seekable = { length: 1 }; crossOrigin: string | null = null;
  constructor() { super(); FakeAudio.last = this; }
  load() {}
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('language', 'en');
  localStorage.setItem('ace-style', 'piano ballad');
  calls = [];
  server = {
    songs: [song('s3', 'Third song'), song('s2', 'Second song'), song('s1', 'First song')],
    liked: [],
    playlists: [{ id: 'p1', name: 'Road trip', kind: 'playlist', songCount: 0 }, { id: 'w1', name: 'Album', kind: 'workspace', songCount: 0 }],
    history: [],
    jobs: {},
    generateReply: { jobId: 'job1', status: 'queued', queuePosition: 1 },
    lm: '',
    songsFailures: 0,
    authHeldUntil: null,
  };
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    let body: any;
    try { body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined; } catch { body = undefined; }
    calls.push({ method, url, body });
    const path = url.split('?')[0];
    if (path === '/api/auth/auto') {
      if (server.authHeldUntil) {
        const wanted = server.authHeldUntil;
        await new Promise<void>(resolve => { const t = setInterval(() => { if (calls.some(c => c.url === wanted)) { clearInterval(t); resolve(); } }, 10); });
      }
      return json({ user: USER, token: 'tok' });
    }
    if (path === '/api/songs' && method === 'GET') {
      if (server.songsFailures > 0) { server.songsFailures -= 1; throw new TypeError('Failed to fetch'); }
      return json({ songs: server.songs });
    }
    if (path === '/api/songs/liked/list') return json({ songs: server.liked });
    if (/^\/api\/songs\/[^/]+\/like$/.test(path)) return json({ liked: true });
    if (/^\/api\/songs\/[^/]+$/.test(path) && method === 'DELETE') return json({ success: true });
    if (/^\/api\/songs\/[^/]+(\/full)?$/.test(path)) {
      const id = path.split('/')[3];
      const s = server.songs.find(x => x.id === id) as { private?: boolean } | undefined;
      const signed = !!(init?.headers as Record<string, string> | undefined)?.Authorization;
      if (s?.private && !signed) return json({ error: 'Access denied' }, 403); // a private song needs the token
      return s ? json({ song: s }) : json({ error: 'not found' }, 404);
    }
    if (path === '/api/playlists' && method === 'GET') return json({ playlists: server.playlists });
    if (path === '/api/playlists/workspace-song-ids') return json({ songIds: [] });
    if (/^\/api\/playlists\/[^/]+\/songs$/.test(path) && method === 'POST') return json({ success: true });
    if (/^\/api\/playlists\/[^/]+$/.test(path)) {
      const pl = server.playlists.find(p => path.endsWith(p.id));
      const signed = !!(init?.headers as Record<string, string> | undefined)?.Authorization;
      if (pl?.private && !signed) return json({ error: 'Access denied' }, 403); // a private playlist needs the token
      return json({ playlist: pl, songs: pl?.songs ?? [] });
    }
    if (path === '/api/generate' && method === 'POST') return json(server.generateReply);
    if (path === '/api/generate/history') return json({ jobs: server.history });
    if (path.startsWith('/api/generate/status/')) {
      const id = path.split('/').pop()!;
      if (server.jobs[id] === 'unreachable') throw new TypeError('Failed to fetch'); // the server restarting
      if (server.jobs[id] === 'hang') return new Promise<Response>(() => {});       // no answer at all
      return json(server.jobs[id] ?? { status: 'running', progress: 10 });
    }
    if (path === '/api/generate/model-status') return json({ state: 'ready', activeModel: 'acestep-v15-turbo', connected: true, activeLmModel: server.lm });
    if (path === '/api/generate/create-sample') return json({ caption: 'lofi beat, mellow keys', lyrics: '' });
    if (path === '/api/generate/models') return json({ models: [{ name: 'acestep-v15-turbo', is_active: true }] });
    if (path.startsWith('/api/users/tester')) {
      if (path.endsWith('/songs')) return json({ songs: server.songs });
      if (path.endsWith('/playlists')) return json({ playlists: [] });
      return json({ user: { ...USER, createdAt: '2026-12-01T00:00:00Z' } });
    }
    if (path === '/api/reference-tracks') return json({ tracks: [] });
    return json({});
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

/** Lets promises, lazy pages and React settle, in real time. */
const settle = async (ms = 30) => { await act(async () => { await new Promise(r => setTimeout(r, ms)); }); };
const until = async (check: () => boolean, what: string, tries = 100) => {
  for (let i = 0; i < tries; i++) { if (check()) return; await settle(); }
  throw new Error(`never happened: ${what}\n${container.textContent?.slice(0, 400)}`);
};
const text = () => container.textContent || '';
const open = async (path: string) => {
  window.history.replaceState({}, '', path);
  await act(async () => {
    root.render(<AuthProvider><ResponsiveProvider><App /></ResponsiveProvider></AuthProvider>);
  });
  await until(() => calls.some(c => c.url === '/api/songs'), 'songs loaded');
  await settle();
};

describe('navigation', () => {
  // Break: in the URL effect, drop the '/library' branch → stays on Create.
  it('N1: the address picks the page: /library, /song/<id>, and / opens the profile of the user signed in', async () => {
    await open('/library');
    await until(() => text().includes(en.yourLibrary), 'library page');

    act(() => root.unmount()); root = createRoot(container);
    await open('/song/s2');
    await until(() => text().includes('Second song') && window.location.pathname === '/song/s2', 'song page');

    act(() => root.unmount()); root = createRoot(container);
    await open('/');
    await until(() => window.location.pathname === '/@tester', 'profile address');
  });

  // Break: remove window.addEventListener('popstate', handleUrlChange).
  it('N2: going back in the browser shows the page before again', async () => {
    await open('/library');
    await until(() => text().includes(en.yourLibrary), 'library page');
    window.history.pushState({}, '', '/song/s1');
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await until(() => text().includes('First song') && !text().includes(en.yourLibrary), 'song page after popstate');
    window.history.pushState({}, '', '/library');
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await until(() => text().includes(en.yourLibrary), 'library again');
  });

  // Break: drop the '/training' and '/tools' routes (a reload there went back to the page before).
  it('N3: Training and Tools have an address: opened from the menu, and opened again by a reload', async () => {
    await open('/create');
    const training = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === en.training)!;
    await act(async () => { training.click(); });
    await until(() => window.location.pathname === '/training' && text().includes(en.trainingDescription), 'training page at /training');
    const tools = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === en.tools)!;
    await act(async () => { tools.click(); });
    await until(() => window.location.pathname === '/tools' && text().includes(en.mergeTitle), 'tools page at /tools');

    act(() => root.unmount()); root = createRoot(container);
    await open('/training'); // a reload on Training stays on Training
    await until(() => text().includes(en.trainingDescription), 'training page');
    expect(window.location.pathname).toBe('/training');
  });
});

/** The play overlay on the cover of a song's row in the list. */
const playInList = async (title: string) => {
  const overlays = Array.from(container.querySelectorAll<HTMLElement>('div.cursor-pointer')).filter(d => d.className.includes('backdrop-blur-[1px]'));
  const target = overlays.find(o => {
    let el: HTMLElement | null = o;
    for (let i = 0; i < 8 && el; i++) { el = el.parentElement; if (el?.textContent?.includes(title)) return !['First song', 'Second song', 'Third song'].filter(t => t !== title).some(t => el!.textContent!.includes(t)); }
    return false;
  });
  if (!target) throw new Error(`no play overlay for ${title}`);
  await act(async () => { target.click(); });
  await settle();
};
const playerButton = (icon: string) => {
  // The player's own buttons carry no title (the "Reuse prompt" button of the details panel also shows a repeat icon).
  const svg = Array.from(container.querySelectorAll('svg')).find(s => (s.getAttribute('class') || '').split(' ').includes(`lucide-${icon}`) && s.closest('button') && !s.closest('button')!.title);
  if (!svg) throw new Error(`no ${icon} button`);
  return svg.closest('button') as HTMLButtonElement;
};
const audio = () => FakeAudio.last!;
const playingId = () => audio().src.match(/\/audio\/(s\d)/)?.[1];

describe('player', () => {
  // Break: in the spacebar effect, drop setIsPlaying(prev => !prev).
  it('P1: a song played from the list goes to the player; the space bar pauses and plays again', async () => {
    await open('/create');
    await playInList('Second song');
    await until(() => playingId() === 's2' && !audio().paused, 's2 playing');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' })); });
    await until(() => audio().paused, 'paused by space');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' })); });
    await until(() => !audio().paused, 'playing again by space');
  });

  // Break: remove `playNextRef.current = playNext` (the ended listener keeps the first playNext).
  it('P2: when a song ends the next one starts; in "repeat one" the same one starts again', async () => {
    await open('/create');
    await playInList('Third song');
    await until(() => playingId() === 's3', 's3 playing');
    await act(async () => { audio().dispatchEvent(new Event('ended')); });
    await until(() => playingId() === 's2', 'next song after ended');

    await act(async () => { playerButton('repeat').click(); }); // all → one
    await until(() => Array.from(container.querySelectorAll('svg')).some(s => (s.getAttribute('class') || '').includes('repeat-1') || (s.getAttribute('class') || '').includes('repeat1')), 'repeat one shown');
    audio().currentTime = 50;
    await act(async () => { audio().dispatchEvent(new Event('ended')); });
    await settle();
    expect(playingId()).toBe('s2');
    expect(audio().currentTime).toBe(0);
  });

  // Break: in playPrevious, change `currentTime > 3` to `currentTime > 300`.
  it('P3: "previous" after 3 s goes back to the start of the song; before, to the song before', async () => {
    await open('/create');
    await playInList('Second song');
    await until(() => playingId() === 's2', 's2 playing');
    audio().currentTime = 5;
    await act(async () => { audio().dispatchEvent(new Event('timeupdate')); });
    await act(async () => { playerButton('skip-back').click(); });
    await settle();
    expect(playingId()).toBe('s2');
    expect(audio().currentTime).toBe(0);
    await act(async () => { audio().dispatchEvent(new Event('timeupdate')); });
    await act(async () => { playerButton('skip-back').click(); });
    await until(() => playingId() === 's3', 'the song before (newest first)');
  });
});

// The panel's Create button (the sidebar's "Create" entry comes first in the page).
const createButton = () => Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.startsWith(en.createButton)).pop() as HTMLButtonElement;
const generatePosts = () => calls.filter(c => c.url === '/api/generate' && c.method === 'POST');

/** Opens the Create page in the Custom view (a style is saved), once the engine has answered (until then Create waits). */
const openCreate = async (path = '/create') => {
  await open(path);
  await until(() => !text().includes('Backend off'), 'engine seen', 150);
  const custom = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === en.custom)!;
  await act(async () => { custom.click(); });
};
/** From here the job polling (every 2 s) runs on a clock the case moves. */
const fakeIntervals = () => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
const poll = async () => { await act(async () => { vi.advanceTimersByTime(2100); }); await settle(); };
const clickCreate = async () => { await act(async () => { createButton().click(); }); await settle(); };
const statusCalls = (job: string) => calls.filter(c => c.url === `/api/generate/status/${job}`).length;


/** Types into a field the way a person does (React listens to the input event). */
const typeInto = async (field: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!;
  await act(async () => { setter.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); });
};

describe('generations', () => {
  // Break: in beginPollingJob, on 'succeeded', drop `await refreshSongsList()`.
  it('G1: Create sends the generation, a card waits, the polling moves it, and the finished song replaces it', async () => {
    await openCreate();
    fakeIntervals();
    await clickCreate();
    expect(generatePosts()).toHaveLength(1);
    expect(generatePosts()[0].body).toMatchObject({ style: 'piano ballad' });
    await until(() => text().includes(en.cancelGeneration), 'card being made');
    server.jobs.job1 = { status: 'queued', queuePosition: 2 };
    await poll();
    await until(() => text().includes('#2'), 'queue position from the polling');
    server.jobs.job1 = { status: 'running', progress: 40, stage: 'stageGenerating' };
    await poll();
    await until(() => !text().includes('#2') && text().includes(en.cancelGeneration), 'card running, no queue position');
    server.jobs.job1 = { status: 'succeeded', progress: 100, result: { audioUrls: ['/audio/s4.mp3'] } };
    server.songs = [song('s4', 'Brand new song'), ...server.songs];
    await poll();
    await until(() => text().includes('Brand new song') && !text().includes(en.cancelGeneration), 'finished song in the list');
  });

  // Break: in beginPollingJob, on 'failed', drop the showToast(...) call.
  it('G2: a failure on the server says so and removes the card', async () => {
    await openCreate();
    fakeIntervals();
    await clickCreate();
    await until(() => text().includes(en.cancelGeneration), 'card being made');
    server.jobs.job1 = { status: 'failed', error: 'CUDA exploded' };
    await poll();
    await until(() => text().includes('CUDA exploded'), 'error shown');
    expect(text()).not.toContain(en.cancelGeneration);
  });

  // Break: in cancelGeneration, drop clearInterval(jobData.pollInterval).
  it('G3: cancelling a running generation tells the server, stops the polling and frees the slot', async () => {
    await openCreate();
    fakeIntervals();
    await clickCreate();
    await until(() => createButton().textContent!.includes('1/10'), 'one slot taken');
    const cancel = Array.from(container.querySelectorAll('button')).find(b => b.textContent === en.cancelGeneration)!;
    await act(async () => { cancel.click(); });
    await settle();
    expect(calls.some(c => c.method === 'POST' && c.url === '/api/generate/cancel/job1')).toBe(true);
    const before = statusCalls('job1');
    await poll(); await poll();
    expect(statusCalls('job1')).toBe(before);
    expect(createButton().textContent).not.toContain('1/10');
  });

  // Break: in cancelGeneration, drop the drainQueueWaiters() call of the server-job branch.
  it('G6: a click waiting behind a running generation (local LM draft) starts once that generation is cancelled', async () => {
    localStorage.setItem('acestep.llm.useOpenRouter', 'false');
    server.lm = 'acestep-5Hz-lm-1.7B';
    await openCreate();
    fakeIntervals();
    await clickCreate(); // no description: sent at once, job1 runs
    expect(generatePosts()).toHaveLength(1);
    server.generateReply = { jobId: 'job2', status: 'queued', queuePosition: 1 };
    const simple = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === en.simple)!;
    await act(async () => { simple.click(); }); // the description is the Simple view's field
    const description = Array.from(container.querySelectorAll('textarea')).find(a => a.placeholder === en.songDescriptionPlaceholder)!;
    if (!description) throw new Error('fields: ' + Array.from(container.querySelectorAll('textarea')).map(a => a.placeholder).join(' | '));
    await typeInto(description, 'a calm lofi beat');
    await clickCreate(); // a description and the engine's LM: its draft waits for job1 to end
    await settle(100);
    expect(calls.some(c => c.url === '/api/generate/create-sample')).toBe(false);
    expect(generatePosts()).toHaveLength(1);
    // The newest card comes first: job1's is the last one.
    const cancel = Array.from(container.querySelectorAll('button')).filter(b => b.textContent === en.cancelGeneration).pop()!;
    await act(async () => { cancel.click(); });
    expect(calls.some(c => c.method === 'POST' && c.url === '/api/generate/cancel/job1')).toBe(true);
    await until(() => calls.some(c => c.url === '/api/generate/create-sample'), 'the waiting draft starts');
    await until(() => generatePosts().length === 2, 'the second generation is sent');
    expect(generatePosts()[1].body).toMatchObject({ style: 'lofi beat, mellow keys' }); // the local LM's draft
  });

  // Break: in beginPollingJob, give the job up on the first failed poll again (cleanupJob in the catch).
  it('G7: a few polls without answer (the server restarting) keep the card, and the song arrives when it answers again', async () => {
    await openCreate();
    fakeIntervals();
    await clickCreate();
    server.jobs.job1 = 'unreachable';
    await poll(); await poll(); await poll();
    expect(text()).toContain(en.cancelGeneration); // still followed
    server.jobs.job1 = { status: 'succeeded', progress: 100, result: { audioUrls: ['/audio/s4.mp3'] } };
    server.songs = [song('s4', 'Brand new song'), ...server.songs];
    await poll();
    await until(() => text().includes('Brand new song') && !text().includes(en.cancelGeneration), 'finished song in the list');
  });

  // Break: in beginPollingJob, never give up (drop the failure limit).
  it('G8: a job the server never answers about again is given up after a while, with a message', async () => {
    await openCreate();
    fakeIntervals();
    await clickCreate();
    server.jobs.job1 = 'unreachable';
    for (let i = 0; i < 29; i++) await poll();
    expect(text()).toContain(en.cancelGeneration);
    await poll();
    await until(() => text().includes(en.jobTrackingLost), 'lost-track message');
    expect(text()).not.toContain(en.cancelGeneration);
  });

  // Break: in beginPollingJob, drop the guard that skips a tick while a poll is waiting.
  it('G9: one status request at a time for a job', async () => {
    await openCreate();
    fakeIntervals();
    await clickCreate();
    server.jobs.job1 = 'hang';
    await poll(); await poll(); await poll();
    expect(statusCalls('job1')).toBe(1);
  });

  // Break: in beginPollingJob, on success, drop the retry of a list reload that failed.
  it('G10: a finished song shows even when the song list cannot be read just as it ends', async () => {
    await openCreate();
    fakeIntervals();
    await clickCreate();
    server.jobs.job1 = { status: 'succeeded', progress: 100, result: { audioUrls: ['/audio/s4.mp3'] } };
    server.songs = [song('s4', 'Brand new song'), ...server.songs];
    server.songsFailures = 1;
    await poll();
    expect(text()).not.toContain('Brand new song'); // the read failed, the card is gone
    await poll();
    await until(() => text().includes('Brand new song'), 'the song shows once the list can be read');
  });

  // Breaks: in createTempSongForClick, file the card under `undefined` instead of activeWorkspaceIdRef.current (the POST
  // loses its workspace); in beginPollingJob, drop the refresh of the workspace open when the job ends.
  it('G4: a song asked from a workspace goes to that workspace, and the workspace open when it ends is refreshed', async () => {
    server.playlists = [...server.playlists, { id: 'w2', name: 'Demos', kind: 'workspace', songCount: 0 }];
    const openWorkspace = async (name: string) => {
      await act(async () => { window.history.pushState({}, '', '/library'); window.dispatchEvent(new PopStateEvent('popstate')); });
      await until(() => text().includes(en.yourLibrary), 'library');
      const tab = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim().startsWith(en.workspaces))!;
      await act(async () => { tab.click(); });
      await until(() => text().includes(name), `workspace ${name} listed`);
      const card = Array.from(container.querySelectorAll<HTMLElement>('*')).find(e => e.children.length === 0 && e.textContent === name)!;
      await act(async () => { card.click(); });
      await until(() => !text().includes(en.yourLibrary), `create page in ${name}`);
    };
    await open('/library');
    await openWorkspace('Album');
    await until(() => !text().includes('Backend off'), 'engine seen', 150);
    const custom = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === en.custom)!;
    await act(async () => { custom.click(); });
    fakeIntervals();
    await clickCreate();
    expect(generatePosts()[0].body).toMatchObject({ workspaceId: 'w1' });

    await openWorkspace('Demos'); // another workspace is open when the job ends
    const demosReads = () => calls.filter(c => c.method === 'GET' && c.url === '/api/playlists/w2').length;
    const before = demosReads();
    server.jobs.job1 = { status: 'succeeded', progress: 100, result: { audioUrls: ['/audio/s4.mp3'] } };
    await poll();
    await until(() => demosReads() > before, 'the workspace open at the end is read again');
  });

  // Breaks: in the resume effect, drop the beginPollingJob(jobId, tempId) loop; give the resumed card no jobId.
  it('G5: a generation still running on the server comes back after a reload, and its polling goes on', async () => {
    server.history = [{ id: 'job9', status: 'running', params: JSON.stringify({ title: 'Resumed song', style: 'jazz' }), created_at: '2026-12-04T10:00:00Z' }];
    fakeIntervals();
    await open('/create');
    await until(() => text().includes('Resumed song'), 'resumed card');
    await poll();
    expect(statusCalls('job9')).toBeGreaterThan(0);
    // Cancel reaches the job the card stands for (its id on the server), not the card's own id.
    const cancel = Array.from(container.querySelectorAll('button')).find(b => b.textContent === en.cancelGeneration)!;
    await act(async () => { cancel.click(); });
    await settle();
    expect(calls.some(c => c.method === 'POST' && c.url === '/api/generate/cancel/job9')).toBe(true);
    const before = statusCalls('job9');
    await poll(); await poll();
    expect(statusCalls('job9')).toBe(before); // and its polling stops
  });
});

/** The card of a song in the list: the nearest block around its title that has its own action buttons. */
const rowOf = (title: string) => {
  const leaf = Array.from(container.querySelectorAll<HTMLElement>('*')).find(e => e.children.length === 0 && e.textContent === title);
  let el: HTMLElement | null = leaf ?? null;
  while (el && !el.querySelector('svg.lucide-thumbs-up')) el = el.parentElement;
  if (!el) throw new Error(`no card for ${title}`);
  return el;
};
const buttonWith = (scope: HTMLElement, icon: string) => {
  const svg = Array.from(scope.querySelectorAll('svg')).find(s => (s.getAttribute('class') || '').split(' ').includes(`lucide-${icon}`));
  if (!svg) throw new Error(`no ${icon} in scope`);
  return svg.closest('button') as HTMLButtonElement;
};
const clickText = async (label: string, scope: ParentNode = document.body) => {
  const el = Array.from(scope.querySelectorAll<HTMLElement>('button, [role=menuitem], div, span')).filter(e => e.textContent?.trim() === label).pop();
  if (!el) throw new Error(`nothing labelled ${label}`);
  await act(async () => { el.click(); });
  await settle();
};

describe('library', () => {
  // Break: in PlaylistDetail, load on [playlistId] only (the page asked before sign-in ended never asks again).
  it('L3: a private playlist opened by a reload shows once signing in is done', async () => {
    server.playlists = [...server.playlists, { id: 'p9', name: 'Secret mix', kind: 'playlist', private: true, songCount: 1,
      songs: [song('s2', 'Second song')] }];
    server.authHeldUntil = '/api/playlists/p9';
    await open('/playlist/p9');
    await until(() => text().includes('Secret mix'), 'the private playlist, once signed in');
  });

  // Break: in SongProfile, load on [songId] only.
  it('L4: a private song opened by a reload shows once signing in is done', async () => {
    server.songs = [...server.songs, song('s9', 'Hidden demo', { private: true })];
    server.authHeldUntil = '/api/songs/s9/full';
    await open('/song/s9');
    await until(() => text().includes('Hidden demo') && !text().includes(en.loadingSong), 'the private song, once signed in');
  });

  // Break: in toggleLike, skip the songsApi.toggleLike call.
  it('L1: liking a song tells the server; deleting one (confirmed) removes it from the list', async () => {
    await open('/create');
    await act(async () => { buttonWith(rowOf('Second song'), 'thumbs-up').click(); });
    await settle();
    expect(calls.some(c => c.method === 'POST' && c.url === '/api/songs/s2/like')).toBe(true);

    await act(async () => { buttonWith(rowOf('First song'), 'ellipsis').click(); });
    await settle();
    await clickText(en.deleteSong);
    await clickText(en.delete);
    await until(() => calls.some(c => c.method === 'DELETE' && c.url === '/api/songs/s1'), 'delete sent');
    await until(() => !text().includes('First song'), 'song gone from the list');
  });

  // Break: in addSongToPlaylist, drop showToast(t('songAddedToPlaylist')).
  it('L2: adding a song to a playlist tells the server and says it is done', async () => {
    await open('/create');
    await act(async () => { buttonWith(rowOf('Third song'), 'ellipsis').click(); });
    await settle();
    await clickText(en.addToPlaylist);
    await until(() => text().includes('Road trip'), 'playlist chooser');
    await clickText('Road trip');
    await until(() => calls.some(c => c.method === 'POST' && c.url === '/api/playlists/p1/songs'), 'add sent');
    expect(calls.find(c => c.url === '/api/playlists/p1/songs')!.body).toEqual({ songId: 's3' });
    await until(() => text().includes(en.songAddedToPlaylist), 'confirmation shown');
  });
});

describe('studio', () => {
  // Break: in the studio-open listener, drop setCurrentView('studio').
  // Break: write a label of SongProfile in English again.
  it('M3: the page of a song speaks the language chosen, date included, and shows no button without effect', async () => {
    const { loadLanguage } = await import('./i18n/translations');
    await loadLanguage('fr');
    localStorage.setItem('language', 'fr');
    server.songs[1] = song('s2', 'Second song', { lyrics: 'la la la', is_public: false, created_at: '2026-12-24T14:47:00Z' });
    await open('/song/s2');
    await until(() => text().includes('la la la'), 'song page');
    const page = Array.from(container.querySelectorAll('h1')).find(h => h.textContent === 'Second song')!.closest('.overflow-hidden')!;
    expect(page.textContent).toMatch(/24 décembre 2026 à \d\d:\d\d/);
    for (const word of ['Par tester', 'PAROLES', 'Privé']) expect(page.textContent).toContain(word);
    for (const word of ['Similar', 'By ', 'Lyrics', 'Private', 'December']) expect(page.textContent).not.toContain(word);
    expect(document.title).toBe('Second song – tester | ACE-Step Studio');
  });

  // Break: leave out one of the handlers given to SongProfile (the entries were there and did nothing).
  it('M1: every entry of the "..." menu of a song page does its job', async () => {
    const click = async (label: string) => {
      const dots = Array.from(container.querySelectorAll('svg')).find(s => /lucide-(ellipsis|more-horizontal)( |$)/.test(s.getAttribute('class') || ''))!;
      await act(async () => { dots.closest('button')!.click(); });
      const entry = Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.trim() === label).pop();
      if (!entry) throw new Error(`no entry ${label}`);
      await act(async () => { entry.click(); });
      await settle();
    };
    const page = async () => {
      act(() => root.unmount()); root = createRoot(container); calls = [];
      await open('/song/s2');
      await until(() => text().includes('la la la'), 'song page');
    };
    server.songs[1] = song('s2', 'Second song', { lyrics: 'la la la' });
    const pick = async (name: string) => {
      await until(() => Array.from(container.querySelectorAll('button')).some(b => b.textContent?.includes(name)), `${name} offered`);
      await act(async () => { Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.includes(name)).pop()!.click(); });
    };

    await page();
    await click(en.addToPlaylist);
    await pick('Road trip');
    await until(() => calls.some(c => c.method === 'POST' && c.url === '/api/playlists/p1/songs' && c.body?.songId === 's2'), 'added to the playlist');

    await page();
    await click(en.addToWorkspace);
    await pick('Album');
    await until(() => calls.some(c => c.method === 'POST' && c.url === '/api/playlists/w1/songs' && c.body?.songId === 's2'), 'added to the workspace');

    await page();
    await click(en.createVideo);
    await until(() => text().includes(en.videoStudio), 'video window');

    await page();
    await click(en.reusePrompt);
    await until(() => Array.from(container.querySelectorAll('textarea')).some(x => x.value === 'la la la'), 'lyrics back in Create');
    expect(window.location.pathname).toBe('/create'); // a reload stays on Create

    // Break: open Create from these two without moving the address (they were missing from this menu before).
    for (const entry of [en.useAsReference, en.coverSong]) {
      await page();
      await click(entry);
      await until(() => window.location.pathname === '/create' && !text().includes('By tester'), `${entry} opens Create`);
      expect(Array.from(container.querySelectorAll('audio')).some(a => (a.getAttribute('src') || '').includes('/audio/s2.mp3')), entry).toBe(true);
    }

    await page();
    await click(en.deleteSong);
    await until(() => text().includes(en.confirmDeleteTitle), 'confirmation');
    expect(text()).toContain('By tester'); // still on the song's page
    await act(async () => { Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.trim() === en.delete).pop()!.click(); });
    await until(() => calls.some(c => c.method === 'DELETE' && c.url === '/api/songs/s2'), 'deleted');
    await until(() => window.location.pathname === '/' && !text().includes('By tester'), 'the page of a deleted song closes');
  });

  // Break: leave out a playlist or workspace handler given to RightSidebar or Player (theirs did nothing either).
  // Break: give the player's actions `currentSong` alone. It shows the selected song before anything is played: its menu did nothing.
  it('M4: the menu of the player works on the song it shows, before anything is played', async () => {
    await open('/create');
    await act(async () => { rowOf('Third song').click(); }); // selected, not played
    await settle();
    const dots = Array.from(container.querySelectorAll('svg.lucide-ellipsis-vertical')).pop(); // the player's: the details panel has one too
    if (!dots) throw new Error('no menu in the player');
    await act(async () => { dots.closest('button')!.click(); });
    const entry = Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.trim() === en.addToPlaylist).pop()!;
    await act(async () => { entry.click(); });
    await settle();
    await until(() => text().includes('Road trip'), 'playlist chooser');
    await clickText('Road trip');
    await until(() => calls.some(c => c.method === 'POST' && c.url === '/api/playlists/p1/songs' && c.body?.songId === 's3'), 'added to the playlist');
  });

  it('M2: the details panel and the player file the song in a playlist and in a workspace', async () => {
    await open('/create');
    await playInList('Second song');
    await until(() => playingId() === 's2', 's2 playing');
    const menus = () => Array.from(container.querySelectorAll('svg')).filter(s => /lucide-(ellipsis|more-)/.test(s.getAttribute('class') || '') && s.closest('button'));
    const rows = new Set(['First song', 'Second song', 'Third song'].map(name => buttonWith(rowOf(name), 'ellipsis')));
    let filed = 0;
    for (const place of menus().map((_, i) => i)) {
      const dots = menus()[place]?.closest('button') as HTMLButtonElement | undefined;
      if (!dots || rows.has(dots)) continue;
      for (const [label, name, url] of [[en.addToPlaylist, 'Road trip', '/api/playlists/p1/songs'], [en.addToWorkspace, 'Album', '/api/playlists/w1/songs']]) {
        await act(async () => { dots.click(); });
        await settle();
        const entry = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === label);
        if (!entry) break; // not a song menu
        calls = [];
        await act(async () => { entry.click(); });
        await until(() => Array.from(container.querySelectorAll('button')).some(b => b.textContent?.includes(name)), `${name} offered by menu ${place}`);
        await act(async () => { Array.from(container.querySelectorAll('button')).filter(b => b.textContent?.includes(name)).pop()!.click(); });
        await until(() => calls.some(c => c.method === 'POST' && c.url === url && c.body?.songId === 's2'), `added by menu ${place}`);
        filed += 1;
        await settle();
      }
    }
    expect(filed).toBe(4); // two places, two entries
  });

  it('S1: audio sent to the editor from a menu opens the Studio page at /studio', async () => {
    const { STUDIO_OPEN_EVENT } = await import('./components/openInStudio');
    await open('/library');
    await until(() => text().includes(en.yourLibrary), 'library');
    await act(async () => {
      window.dispatchEvent(new CustomEvent(STUDIO_OPEN_EVENT, { detail: { items: [{ url: '/audio/s1.mp3', name: 'First song' }] } }));
    });
    await until(() => window.location.pathname === '/studio' && !!container.querySelector('[data-testid="studio-host"]:not(.hidden)'), 'studio shown');
    expect(text()).not.toContain(en.yourLibrary);
  });
});

describe('a page that cannot load', () => {
  // Break: remove the <PageErrorBoundary> around renderContent() in App.tsx (the whole interface unmounts: blank screen).
  it('E1: says so in the page area, with a reload button; the menu stays and another page opens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await open('/news');
    await until(() => text().includes(en.pageLoadFailedTitle), 'the message in the page area');
    expect(Array.from(container.querySelectorAll('button')).some(b => b.textContent === en.reloadPage)).toBe(true);
    const library = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Library')!;
    await act(async () => { library.click(); });
    await until(() => text().includes(en.yourLibrary) && !text().includes(en.pageLoadFailedTitle), 'library opens');
  });
});
