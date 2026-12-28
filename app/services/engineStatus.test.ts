import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchEngine } from './engineStatus';

let answer: () => Promise<Response>;
const ok = (body: object) => async () => new Response(JSON.stringify(body));
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const later = async (ms = 2100) => { vi.advanceTimersByTime(ms); await flush(); };
const leave: Array<() => void> = [];
const watch = (options?: { now?: boolean }) => {
  const seen: unknown[] = [];
  leave.push(watchEngine((s) => seen.push(s && s.activeModel), options));
  return seen;
};

beforeEach(() => {
  vi.useFakeTimers();
  answer = ok({ state: 'ready', activeModel: 'a' });
  vi.stubGlobal('fetch', vi.fn(() => answer()));
});
afterEach(() => { leave.splice(0).forEach((l) => l()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the state of the engine, asked once for the whole page', () => {
  it('one request at a time serves everybody, and nobody left means no request', async () => {
    const [panel, bar] = [watch(), watch({ now: true })];
    await flush();
    expect([panel, bar]).toEqual([[], ['a']]); // the bar shows it at once, the panel at the next reading
    await later();
    expect([panel, bar]).toEqual([['a'], ['a', 'a']]);
    expect(fetch).toHaveBeenCalledTimes(2);
    leave.splice(0).forEach((l) => l());
    await later(10_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('somebody who comes later with "now" gets the last state without a request', async () => {
    watch({ now: true });
    await flush();
    const late = watch({ now: true });
    await flush();
    expect(late).toEqual(['a']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('says when the server does not answer, and gives up a request that hangs', async () => {
    const seen = watch();
    answer = async () => { throw new TypeError('Failed to fetch'); };
    await later();
    expect(seen).toEqual([null]);
    vi.mocked(fetch).mockImplementation((_u, init) => new Promise((_r, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    await later();
    await later(2000);
    expect(fetch).toHaveBeenCalledTimes(2);
    await later(8000);
    expect(seen).toEqual([null, null]);
  });

  it('a listener that fails does not keep the others from hearing', async () => {
    leave.push(watchEngine(() => { throw new Error('broken'); }));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seen = watch();
    await later();
    expect(seen).toEqual(['a']);
    quiet.mockRestore();
  });
});
