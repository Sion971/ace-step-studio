// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { jobsApi } from './jobsApi';

afterEach(() => vi.unstubAllGlobals());
const answer = (status: number) => vi.stubGlobal('fetch', async () => new Response('{}', { status }));

it('a song the server does not know any more is cancelled; one it could not stop is not', async () => {
  answer(404);
  await jobsApi.cancel('j', 'tok');
  answer(500);
  await expect(jobsApi.cancel('j', 'tok')).rejects.toThrow();
  await expect(jobsApi.cancelAll('tok')).rejects.toThrow();
});
