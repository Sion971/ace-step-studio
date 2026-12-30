// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { request, RequestError } from './request';

afterEach(() => vi.unstubAllGlobals());

it('sends the body and the token, and gives the answer', async () => {
  const fetched = vi.fn(async () => new Response('{"a":1}'));
  vi.stubGlobal('fetch', fetched);
  expect(await request('/api/x', { method: 'POST', body: { b: 2 }, token: 'tok' })).toEqual({ a: 1 });
  const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
  expect([url, init.method, init.body]).toEqual(['/api/x', 'POST', '{"b":2}']);
  expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' });
});

it('an error keeps what the server said, its code and its figures', async () => {
  vi.stubGlobal('fetch', async () => new Response('{"error":"full","code":"disk_full","neededBytes":2,"freeBytes":1}', { status: 507 }));
  await expect(request('/api/x')).rejects.toMatchObject({ message: 'full', status: 507, code: 'disk_full', neededBytes: 2, freeBytes: 1 });
  vi.stubGlobal('fetch', async () => new Response('<html>', { status: 502 }));
  const error = await request('/api/x').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(RequestError);
  expect((error as RequestError).message).toBe('HTTP 502');
});

// The files that still call fetch by themselves. A file leaves this list when its requests go through services/; none comes in.
const STILL_DIRECT = [
  'components/AudioWaveform.tsx', 'components/LoudnessNormalizationModal.tsx', 'components/MidiPianoRoll.tsx', 'components/NewsPage.tsx',
  'components/ScoreView.tsx', 'components/SetupScreen.tsx', 'components/StudioPage.tsx', 'components/VoiceRecorder.tsx', 'components/singMelody.ts',
  'components/training/TrainTab.tsx', 'components/useAudioSource.ts', 'components/useGenerationJobs.ts', 'components/useLibraryActions.ts',
  'components/useLibraryData.ts', 'components/useStudioLinks.ts', 'utils/downloadSong.ts',
];
it('no other screen calls fetch: a request goes through services/', () => {
  const root = path.resolve(__dirname, '..');
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'App.tsx', 'components', 'utils', 'context'], { cwd: root, encoding: 'utf8' }).split('\n');
  const direct = files.filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.') && existsSync(path.join(root, f)) && /(?<![\w.])fetch\(/.test(readFileSync(path.join(root, f), 'utf8')));
  expect(direct.sort()).toEqual([...STILL_DIRECT].sort());
});
