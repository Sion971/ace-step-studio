// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrainTab } from './TrainTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// The "copy the path" button of a finished run. The browser can refuse the copy, and has no clipboard at all when the
// studio is opened from another computer over plain http (LAN mode): the button said "copied" or threw.
describe('training tab, copying the output path', () => {
  let container: HTMLDivElement;
  let root: Root;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  const doneStatus = { state: 'completed', message: '', pid: null, epoch: 10, totalEpochs: 10, loss: 0.1, bestLoss: 0.1, lastEpochSec: 1,
    etaSec: null, lastCheckpoint: null, trainableParams: null, elapsedSec: 10, metrics: [], log: '', lastError: null, outputPath: '/out/my-lora' };

  beforeEach(async () => {
    unhandled.length = 0;
    process.on('unhandledRejection', onUnhandled);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => ({
      ok: true, json: async () => (String(url).includes('/api/training/status') ? doneStatus : { state: 'ready', download: {} }),
    })));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<TrainTab token="tok" t={(k: string) => k} markStep={() => {}} />); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  });
  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const copyButton = () => container.querySelector('button[aria-label="copyPath"]') as HTMLButtonElement;
  const press = async () => {
    await act(async () => { copyButton().click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  };

  it('a refused copy says nothing was copied and leaves no unhandled error', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } }); // a plain function: vi.fn marks a rejection handled
    const before = copyButton().innerHTML;
    await press();
    expect(unhandled).toEqual([]);
    expect(copyButton().innerHTML).toBe(before);
  });

  it('no clipboard (plain http from another computer) does not throw', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => { errors.push(e.error); e.preventDefault(); };
    window.addEventListener('error', onError);
    await press();
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  it('a copy that works shows it', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const before = copyButton().innerHTML;
    await press();
    expect(writeText).toHaveBeenCalledWith('/out/my-lora');
    expect(copyButton().innerHTML).not.toBe(before);
  });
});
