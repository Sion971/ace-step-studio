// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { audioApi, fileOf } from './audioApi';
import { failureKey } from './request';

afterEach(() => vi.unstubAllGlobals());
const answer = (make: () => Response) => vi.stubGlobal('fetch', vi.fn(async () => make()));

it('a file that is gone is not given as if it were the audio', async () => {
  answer(() => new Response('{"error":"Not found"}', { status: 404 }));
  const error = await fileOf('/api/demucs/stems/x/vocals.wav').catch((e: unknown) => e);
  expect(failureKey(error)).toBe('audioFileGone');
  answer(() => new Response('', { status: 500 }));
  expect(failureKey(await fileOf('/audio/a.mp3').catch((e: unknown) => e))).toBeNull();
});

it('a server that does not answer has its text, a bug of the page has not', () => {
  for (const said of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed']) expect(failureKey(new TypeError(said))).toBe('networkError');
  expect(failureKey(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBeNull();
});

it('a conversion where no note is heard gives no file', async () => {
  answer(() => new Response('{"warning":"none","noteCount":0}', { headers: { 'Content-Type': 'application/json' } }));
  expect(await audioApi.toMidi(new Blob(['x']), false)).toBeNull();
  answer(() => new Response(new Blob(['midi'])));
  expect(await (await audioApi.toMidi(new Blob(['x']), true))!.text()).toBe('midi');
});

it('a normalized audio comes with the levels the server measured', async () => {
  answer(() => new Response(new Blob(['x']), { headers: { 'X-Original-LUFS': '-20.0', 'X-Result-LUFS': '-14.0' } }));
  expect(await audioApi.normalize(new FormData())).toMatchObject({ original: '-20.0', result: '-14.0' });
});
