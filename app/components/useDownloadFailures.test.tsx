// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { saveSongAudio } from '../utils/downloadSong';
import { useDownloadFailures } from './useDownloadFailures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Break: write the failure in the browser's console only, as the three download buttons did.
it('a download that fails says why, and one that works says nothing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const said: string[] = [];
  const Host = () => { useDownloadFailures((message) => said.push(message), (key) => key); return null; };
  const root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Host />); });
  const song = { title: 'Gone', audioUrl: '/audio/gone.flac' };
  for (const answer of [
    async () => new Response('', { status: 404 }), async () => { throw new TypeError('Failed to fetch'); },
    async () => new Response('', { status: 500 }), async () => new Response(new Blob(['x'])),
  ]) { vi.stubGlobal('fetch', vi.fn(answer)); await saveSongAudio(song); }
  expect(said).toEqual(['audioFileGone', 'networkError', 'downloadFailed']);
  act(() => root.unmount());
});
