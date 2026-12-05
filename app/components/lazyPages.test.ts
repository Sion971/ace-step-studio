// The pages that are not shown at start (and the heavy libraries only some of them use) load when they are first opened,
// so the first screen does not wait for them. These checks keep it so: a page imported again by App.tsx would put it back
// in the first file, and a loader with a misspelt export would only fail when the page is opened.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PAGE_LOADERS, retryOnce } from './lazyPages';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(path.join(here, rel), 'utf8');
/** A value import (not `import type`) of a module, as written in the file. */
const importsValue = (src: string, from: string) =>
  new RegExp(`^import (?!type )[^;]*from '${from.replace(/[./]/g, m => `\\${m}`)}';`, 'm').test(src);

const PAGES = ['LibraryView', 'UserProfile', 'PlaylistDetail', 'SongProfile', 'SearchPage', 'TrainingPanel', 'ToolsPanel', 'NewsPage', 'StudioPage'];

describe('pages loaded when first opened', () => {
  it('each loader gives the page component', async () => {
    expect(Object.keys(PAGE_LOADERS).sort()).toEqual([...PAGES].sort());
    for (const name of PAGES) {
      const mod = await PAGE_LOADERS[name as keyof typeof PAGE_LOADERS]();
      expect(typeof mod.default, name).toBe('function');
    }
  }, 60_000);

  it('App.tsx imports none of them directly', () => {
    const app = read('../App.tsx');
    for (const name of PAGES) expect(importsValue(app, `./components/${name}`), name).toBe(false);
  });

  it('the piano roll (Tone.js) and the OpenRouter SDK load only when used', () => {
    expect(importsValue(read('StemSeparationModal.tsx'), './MidiPianoRoll')).toBe(false);
    expect(importsValue(read('../services/llm/openrouter.ts'), '@openrouter/sdk')).toBe(false);
  });
});

describe('retryOnce: a page whose file failed to load is asked once more', () => {
  // React.lazy keeps a failed load for the life of the tab: without a retry, a page that failed once (the server
  // restarting) showed the error again each time it was opened, until the tab was reloaded.
  it('tries again after a short wait, and the page loads if the second try works', async () => {
    vi.useFakeTimers();
    const load = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ default: 'page' });
    const done = retryOnce(load, 1000)();
    await vi.advanceTimersByTimeAsync(999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(done).resolves.toEqual({ default: 'page' });
    expect(load).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('gives up after the second failure (the page then shows its message)', async () => {
    vi.useFakeTimers();
    const load = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const done = retryOnce(load, 1000)();
    const caught = done.catch(e => e);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await caught).toBeInstanceOf(TypeError);
    expect(load).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('every page loader retries', () => {
    const src = read('lazyPages.ts');
    for (const name of PAGES) expect(new RegExp(`${name}: retryOnce\\(`).test(src), name).toBe(true);
  });
});

describe('the MIDI piano roll', () => {
  it('is asked once more if its file fails, and a failure stays inside the stem window', () => {
    const src = read('StemSeparationModal.tsx');
    expect(src).toMatch(/const MidiPianoRoll = lazy\(retryOnce\(/);
    expect(src).toMatch(/<PageErrorBoundary[^>]*>\s*<Suspense fallback=\{null\}>\s*<MidiPianoRoll/);
  });
});
