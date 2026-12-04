// The pages that are not shown at start (and the heavy libraries only some of them use) load when they are first opened,
// so the first screen does not wait for them. These checks keep it so: a page imported again by App.tsx would put it back
// in the first file, and a loader with a misspelt export would only fail when the page is opened.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PAGE_LOADERS } from './lazyPages';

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
