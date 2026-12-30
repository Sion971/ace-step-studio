// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { importsApi } from './importsApi';

const calls: [string, RequestInit][] = [];
const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
  calls.push([url, init]);
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
});
afterEach(() => { vi.unstubAllGlobals(); calls.length = 0; });

it('sends a file as a form: the browser writes the type itself', async () => {
  answer({ track: { id: 't' }, whisper_available: true }, 201);
  expect(await importsApi.upload(new File(['x'], 'a.mp3'), 'tok')).toMatchObject({ track: { id: 't' }, whisper_available: true });
  const [url, init] = calls[0];
  expect([url, init.method, (init.body as FormData).get('audio')]).toEqual(['/api/reference-tracks', 'POST', expect.any(File)]);
  expect(new Headers(init.headers).get('content-type')).toBeNull();
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer tok');
});

it('says the cause of a refusal, and never "Unexpected token <"', async () => {
  answer({ error: 'Failed to upload reference track', details: 'No space left on device' }, 500);
  await expect(importsApi.upload(new File(['x'], 'a.mp3'), 'tok')).rejects.toThrow('No space left on device');
  answer('<html>Too large</html>', 413);
  await expect(importsApi.upload(new File(['x'], 'a.mp3'), 'tok')).rejects.toThrow('HTTP 413');
  answer({}, 201);
  await expect(importsApi.copy('reverse', { audioUrl: '/a', filename: 'b' }, 'tok')).rejects.toThrow();
});

it('an import already gone counts as deleted; one refused does not', async () => {
  answer({ error: 'Track not found' }, 404);
  await importsApi.remove('t', 'tok');
  answer({ error: 'Internal server error' }, 500);
  await expect(importsApi.remove('t', 'tok')).rejects.toThrow('Internal server error');
  answer({ error: 'x' }, 500);
  await expect(importsApi.keepDuration('t', 12, 'tok')).rejects.toThrow();
});
