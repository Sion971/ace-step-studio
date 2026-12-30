// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { songsApi, studioProjectsApi, usersApi } from './api';

afterEach(() => vi.unstubAllGlobals());
const answer = (make: () => Response) => { const f = vi.fn(async (_url: string, _init?: RequestInit) => make()); vi.stubGlobal('fetch', f); return f; };
const file = new File(['x'], 'a.wav');

// Break: put the whole answer in the message ("regen-cover failed 413: {"error":...}"), as the cover window showed it.
it('a cover refused gives the words of the server, not its raw answer', async () => {
  answer(() => new Response('{"error":"The image is too large"}', { status: 413 }));
  await expect(songsApi.regenCover('s1', new Blob(['x']), 'tok')).rejects.toThrow(/^The image is too large$/);
});

it('the cover of an import goes to the import, with the token', async () => {
  const fetched = answer(() => new Response('{"coverUrl":"/c.png"}'));
  expect(await songsApi.regenCover('upload_t1', new Blob(['x']), 'tok')).toEqual({ coverUrl: '/c.png' });
  expect(fetched.mock.calls[0][0]).toBe('/api/reference-tracks/t1/cover');
  expect(fetched.mock.calls[0][1]!.headers).toEqual({ Authorization: 'Bearer tok' }); // no type: the browser writes it, with its boundary
});

it('a file refused gives the cause when the server knows it', async () => {
  answer(() => new Response('{"error":"The audio could not be stretched","details":"ffmpeg: no such filter"}', { status: 422 }));
  await expect(songsApi.stretchSongAudio(file, 1.1, 'tok')).rejects.toThrow('ffmpeg: no such filter');
  await expect(usersApi.uploadBanner(file, 'tok')).rejects.toThrow('ffmpeg: no such filter');
});

it('a cover that cannot be made keeps its code', async () => {
  answer(() => new Response('{"code":"training_running","error":"busy"}', { status: 409 }));
  await expect(songsApi.generateCover('p', 'tok')).rejects.toMatchObject({ name: 'CoverApiError', code: 'training_running', message: 'busy' });
  answer(() => new Response('<html>', { status: 500 }));
  await expect(songsApi.generateCover('p', 'tok')).rejects.toMatchObject({ code: 'AI_FAILED' });
  answer(() => new Response(new Blob(['png']), { headers: { 'X-Cover-Seed': '7' } }));
  expect((await songsApi.generateCover('p', 'tok')).seed).toBe(7);
});

it('a project is saved, read back, and its backup too', async () => {
  answer(() => new Response('{"project":{"id":"p1"}}'));
  expect(await studioProjectsApi.save(new Blob(['x']), 'Mix', 'tok')).toEqual({ id: 'p1' });
  const fetched = answer(() => new Response('data'));
  expect(new TextDecoder().decode(await studioProjectsApi.load('a/b', 'tok'))).toBe('data');
  expect(fetched.mock.calls[0][0]).toBe('/api/studio-projects/a%2Fb/file');
  answer(() => new Response('{}', { status: 404 }));
  await expect(studioProjectsApi.loadDraft('tok')).rejects.toThrow();
});
