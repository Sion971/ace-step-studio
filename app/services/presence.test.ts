// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import { startPresence } from './presence';

afterEach(() => vi.unstubAllGlobals());

describe('startPresence', () => {
  it('opens one event stream on /api/presence', () => {
    const opened: string[] = [];
    vi.stubGlobal('EventSource', class { constructor(url: string) { opened.push(url); } addEventListener() {} });
    expect(startPresence()).not.toBeNull();
    expect(opened).toEqual(['/api/presence']);
  });

  it('does nothing where the browser has no EventSource', () => {
    vi.stubGlobal('EventSource', undefined);
    expect(startPresence()).toBeNull();
  });

  it('never breaks the page if opening fails', () => {
    vi.stubGlobal('EventSource', class { constructor() { throw new Error('blocked'); } });
    expect(startPresence()).toBeNull();
  });

  it('reads the page again when another library comes back with the server, and only then', () => {
    let say: (id: string) => void = () => {};
    vi.stubGlobal('EventSource', class { addEventListener(_name: string, f: (e: { data: string }) => void) { say = (data) => f({ data }); } });
    const reload = vi.fn();
    startPresence(reload);
    say('a'); say('a');
    expect(reload).not.toHaveBeenCalled();
    say('b');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
