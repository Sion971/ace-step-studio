// After an update the page still open in the browser asks for files of the previous build, which are gone: opening a
// page loaded on demand would fail. The page is then reloaded, at most once in a short while, so a file really missing
// cannot reload it in a loop.
import { describe, expect, it, vi } from 'vitest';
import { reloadOnStaleChunk, STALE_RELOAD_KEY } from './staleChunk';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
};

describe('reloadOnStaleChunk', () => {
  it('reloads the page the first time a file of the build is missing, and keeps the error from showing', () => {
    const reload = vi.fn();
    const storage = memory();
    const event = { preventDefault: vi.fn() };
    reloadOnStaleChunk(event, { reload, storage, now: 1000 });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(storage.getItem(STALE_RELOAD_KEY)).toBe('1000');
  });

  it('does not reload again within 10 s: the error goes on as usual', () => {
    const reload = vi.fn();
    const storage = memory();
    reloadOnStaleChunk({ preventDefault: vi.fn() }, { reload, storage, now: 1000 });
    const event = { preventDefault: vi.fn() };
    reloadOnStaleChunk(event, { reload, storage, now: 9000 });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).not.toHaveBeenCalled();
    reloadOnStaleChunk({ preventDefault: vi.fn() }, { reload, storage, now: 12_000 });
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('still reloads when the browser storage is not available', () => {
    const reload = vi.fn();
    const storage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    reloadOnStaleChunk({ preventDefault: vi.fn() }, { reload, storage, now: 1000 });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
