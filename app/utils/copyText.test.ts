import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from './copyText';

describe('copyText', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('says true when the text was copied', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await expect(copyText('abc')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('abc');
  });
  it('says false when the browser refuses', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    await expect(copyText('abc')).resolves.toBe(false);
  });
  it('says false with no clipboard (plain http from another computer)', async () => {
    vi.stubGlobal('navigator', {});
    await expect(copyText('abc')).resolves.toBe(false);
  });
});
