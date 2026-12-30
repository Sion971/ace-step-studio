// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { failureText } from './request';
import { separateStems, sungWordTimes } from './separateStems';

afterEach(() => vi.unstubAllGlobals());
const t = (key: string) => key;
const server = (answers: Record<string, () => Response | Promise<Response>>) => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { calls.push(url); return answers[url](); }));
  return calls;
};
const said = (audioUrl: string) => separateStems(audioUrl, 4).then(() => 'separated', (e: unknown) => failureText(e, t, 'no reason'));

// Break: take whatever comes back for the song. Its error page went to Demucs, whose failure said nothing of the cause.
it('a song whose file is gone is not sent to the separation', async () => {
  const calls = server({ '/audio/gone.flac': () => new Response('{"error":"Not found"}', { status: 404 }) });
  expect(await said('/audio/gone.flac')).toBe('audioFileGone');
  expect(calls).toEqual(['/audio/gone.flac']);
});

it('a separation refused gives the reason of the server, or that it failed', async () => {
  const song = () => new Response(new Blob(['x']));
  server({ '/a': song, '/api/demucs/separate': () => new Response('{"error":"The card is busy"}', { status: 409 }) });
  expect(await said('/a')).toBe('The card is busy');
  server({ '/a': song, '/api/demucs/separate': () => new Response('<html>', { status: 500 }) });
  expect(await said('/a')).toBe('no reason');
  server({ '/a': song, '/api/demucs/separate': () => { throw new TypeError('Failed to fetch'); } });
  expect(await said('/a')).toBe('networkError');
  server({ '/a': song, '/api/demucs/separate': () => new Response('{"success":true,"stems":{"bass":"/b"}}') });
  expect((await separateStems('/a', 4)).stems).toEqual({ bass: '/b' });
});

it('the sung moments come in order and once; none when the server cannot tell', async () => {
  server({ '/api/sung-words': () => new Response('{"words":[{"time":3},{"time":1}],"heard":[2,3]}') });
  expect(await sungWordTimes('/a', '', 'tok')).toEqual([1, 2, 3]);
  server({ '/api/sung-words': () => new Response('{}', { status: 500 }) });
  expect(await sungWordTimes('/a', '', 'tok')).toEqual([]);
});
