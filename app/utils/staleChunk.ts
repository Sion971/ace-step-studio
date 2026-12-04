// After an update (git pull, then a new build), a page still open in the browser asks for the files of the previous build,
// which are gone: opening a page loaded on demand would fail. Vite then fires `vite:preloadError`; the page is reloaded,
// which fetches the new build. At most once every RELOAD_GAP_MS, so a file that is really missing cannot reload in a loop.
export const STALE_RELOAD_KEY = 'ace-stale-chunk-reload';
const RELOAD_GAP_MS = 10_000;

interface Storage { getItem(key: string): string | null; setItem(key: string, value: string): void }

export function reloadOnStaleChunk(
  event: { preventDefault(): void },
  { reload, storage, now }: { reload: () => void; storage: Storage; now: number },
): void {
  let last = 0;
  try { last = Number(storage.getItem(STALE_RELOAD_KEY)) || 0; } catch { /* no storage: reload anyway */ }
  if (last && now - last < RELOAD_GAP_MS) return;
  try { storage.setItem(STALE_RELOAD_KEY, String(now)); } catch { /* no storage */ }
  event.preventDefault();
  reload();
}

export function watchStaleChunks(): void {
  window.addEventListener('vite:preloadError', (event) => {
    const storage: Storage = {
      getItem: (k) => window.sessionStorage.getItem(k),
      setItem: (k, v) => window.sessionStorage.setItem(k, v),
    };
    reloadOnStaleChunk(event, { reload: () => window.location.reload(), storage, now: Date.now() });
  });
}
