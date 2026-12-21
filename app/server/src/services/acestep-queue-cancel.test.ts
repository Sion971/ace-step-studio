// @vitest-environment node
// Cancelling the generation that is running must not take the next one out of the queue.
import { describe, it, expect, vi } from 'vitest';

const clients: Array<{ reject: (e: Error) => void }> = [];

// A generation runs in the engine until the engine ends it (a cancel interrupts it there): here, until the test rejects it.
vi.mock('./engine-generate.js', () => ({
  runEngineGeneration: () => new Promise((_resolve, reject) => { clients.push({ reject }); }),
}));
vi.mock('./gradio-client.js', () => ({
  isGradioAvailable: async () => true,
  getGradioClient: async () => { throw new Error('not used for generations'); },
  resetGradioClient: () => {},
  callInitServiceWrapper: async () => {},
  fetchCurrentInitServiceValues: async () => ({}),
  MAIN_MODEL_PATH_COMPONENT_ID: 0,
}));
vi.mock('./ai-cover.js', () => ({ aiCover: {}, waitForCoverBeforeGeneration: async () => {} }));
vi.mock('./model-switch.js', () => ({ isModelSwitching: () => false, waitForModelSwitch: async () => true }));
vi.mock('./pipeline-manager.js', () => ({ pipelineManager: { restartEngine: () => false, whenReady: async () => true } }));

const { generateMusicViaAPI, cancelJob, cancelAllJobs, getJobStatus } = await import('./acestep.js');

const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};

const params = { taskType: 'text2music', prompt: 'test', lyrics: '', duration: 30 } as any;

describe('the generation queue', () => {
  it('runs B after A when A is cancelled while running (C waits behind B)', async () => {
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
});
