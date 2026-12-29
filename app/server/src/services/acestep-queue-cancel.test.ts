// @vitest-environment node
// Cancelling the generation that is running must not take the next one out of the queue.
import { describe, it, expect, vi } from 'vitest';

const clients: Array<{ reject: (e: Error) => void }> = [];

// A generation runs in the engine until the engine ends it (a cancel interrupts it there): here, until the test rejects it.
vi.mock('./engine-generate.js', () => ({
  runEngineGeneration: () => new Promise((_resolve, reject) => { clients.push({ reject }); }),
}));
const asked: string[] = [];
vi.mock('./engine-door.js', () => ({ engineFetch: async (route: string) => { asked.push(route); return new Response('{}'); } }));
let isEngineUp = true;
vi.mock('./engine-available.js', () => ({ isEngineAvailable: async () => isEngineUp }));
vi.mock('./model-switch.js', () => ({ isModelSwitching: () => false, waitForModelSwitch: async () => true }));
vi.mock('./pipeline-manager.js', () => ({ pipelineManager: { restartEngine: () => false, whenReady: async () => true } }));

const { work } = await import('./work.js');
const { generateMusicViaAPI, cancelJob, cancelAllJobs, cleanupJob, getJobStatus, stopJob, stopAllJobs } = await import('./acestep.js');

const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};

const params = { taskType: 'text2music', prompt: 'test', lyrics: '', duration: 30 } as any;

describe('the generation queue', () => {
  it('a song waits for whoever holds the card (Whisper, stems, a cover), and is known as working meanwhile', async () => {
    clients.length = 0;
    const log = vi.spyOn(console, 'log');
    const whisper = work.begin('whisper', { card: true });
    const { jobId } = await generateMusicViaAPI(params);
    await new Promise((r) => setTimeout(r, 300));
    expect(clients).toHaveLength(0);
    expect(work.has('song')).toBe(true);
    whisper.leaveCard(); // it goes on, on the processor
    await until(() => clients.length === 1);
    expect(log.mock.calls.flat().join()).toMatch(/the card is free after \d+\.\d s/);
    log.mockRestore();
    cancelJob(jobId);
    clients[0].reject(new Error('Generation cancelled'));
    await until(() => !work.has('song'));
    whisper.end();
  });

  it('a song cancelled while it waits for the card is never made', async () => {
    clients.length = 0;
    const cover = work.begin('cover', { card: true });
    const { jobId: a } = await generateMusicViaAPI(params);
    const { jobId: b } = await generateMusicViaAPI(params);
    cancelJob(a);
    cover.end();
    await until(() => clients.length === 1);
    expect((await getJobStatus(b)).status).toBe('running');
    cancelJob(b);
    clients[0].reject(new Error('Generation cancelled'));
    await until(() => !work.has('song'));
    expect(clients).toHaveLength(1);
  });

  it('a song cancelled while the engine starts is never made', async () => {
    clients.length = 0;
    isEngineUp = false;
    const { jobId: a } = await generateMusicViaAPI(params);
    const { jobId: b } = await generateMusicViaAPI(params);
    await new Promise((r) => setTimeout(r, 50));
    expect((await getJobStatus(a)).status).toBe('running');
    cancelJob(a);
    isEngineUp = true;
    await until(() => clients.length === 1);
    expect((await getJobStatus(b)).status).toBe('running'); // the one asked of the engine is B
    expect(await getJobStatus(a)).toMatchObject({ status: 'failed', error: 'Cancelled by user' });
    cancelJob(b);
    clients[0].reject(new Error('Generation cancelled'));
    await until(() => !work.has('song'));
    expect(clients).toHaveLength(1);
  }, 10000);

  it('nor when the page has already heard of its end, which takes it out of the memory', async () => {
    clients.length = 0;
    isEngineUp = false;
    const { jobId: a } = await generateMusicViaAPI(params);
    await new Promise((r) => setTimeout(r, 50));
    cancelJob(a);
    cleanupJob(a);
    isEngineUp = true;
    await until(() => !work.has('song') || clients.length > 0);
    expect(clients).toHaveLength(0);
  }, 10000);

  it('runs B after A when A is cancelled while running (C waits behind B)', async () => {
    clients.length = 0;
    const { jobId: a } = await generateMusicViaAPI(params);
    const { jobId: b } = await generateMusicViaAPI(params);
    const { jobId: c } = await generateMusicViaAPI(params);
    await until(() => clients.length === 1);
    expect((await getJobStatus(a)).status).toBe('running');

    expect(cancelJob(a)).toBe(true);
    expect((await getJobStatus(b)).queuePosition).toBe(1);
    clients[0].reject(new Error('Cancelled by user'));

    await until(() => clients.length === 2);
    expect((await getJobStatus(a)).status).toBe('failed');
    expect((await getJobStatus(b)).status).toBe('running');
    const statusC = await getJobStatus(c);
    expect(statusC.status).toBe('queued');
    expect(statusC.queuePosition).toBe(2); // the running job counts as the first place, as when a job is queued

    cancelAllJobs();
    clients[1].reject(new Error('Cancelled by user'));
  });

  it('stops the engine too for the song being made, and leaves it alone for one that waits', async () => {
    clients.length = 0;
    const { jobId: a } = await generateMusicViaAPI(params);
    const { jobId: b } = await generateMusicViaAPI(params);
    await until(() => clients.length === 1);

    expect(await stopJob(b)).toBe(true);
    expect(asked).toEqual([]);
    expect(await stopJob(a)).toBe(true);
    expect(asked).toEqual(['/v1/cancel']); // before, the card finished the song for nobody, and the next one waited for it
    clients[0].reject(new Error('Generation cancelled'));
    await until(() => (clients.length === 1));
    expect(await stopJob(a)).toBe(true); // a second click: nothing runs any more
    expect(asked).toEqual(['/v1/cancel']);

    const { jobId: c } = await generateMusicViaAPI(params);
    await until(() => clients.length === 2);
    expect(await stopAllJobs()).toBe(1);
    expect(asked).toEqual(['/v1/cancel', '/v1/cancel']);
    clients[1].reject(new Error('Generation cancelled'));
    await until(() => clients.length === 2);
    expect((await getJobStatus(c)).status).toBe('failed');
  });
});
