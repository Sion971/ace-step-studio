// @vitest-environment node
// The engine's JSON generation route: start a task, ask for it until it is done.
import { describe, it, expect } from 'vitest';
import { runEngineGeneration } from './engine-generate.js';

type Reply = { status: number; body: unknown } | Error;

function fakeFetch(replies: Reply[]) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method || 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = replies.shift();
    if (!reply) throw new Error('no more replies');
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const result = {
  audio_paths: ['/e/gradio_outputs/batch_1/a.flac'], files: ['/e/gradio_outputs/batch_1/a.flac', '/e/gradio_outputs/batch_1/a.json'],
  generation_info: '- DiT phase: 12.0s', status: 'Generation Complete', seed: '831001', lrcs: ['[00:01.00]la'], scores: ['Done!'],
};

describe('runEngineGeneration', () => {
  it('sends the named fields, then asks for the task until it is done', async () => {
    const { fetchImpl, calls } = fakeFetch([
      { status: 200, body: { task_id: 't1' } },
      { status: 200, body: { status: 'running' } },
      { status: 200, body: { status: 'succeeded', result } },
    ]);
    const out = await runEngineGeneration({ captions: 'x', seed: '1' }, { apiUrl: 'http://e:8001', pollMs: 1, fetchImpl });
    expect(out).toEqual(result);
    expect(calls[0]).toEqual({ url: 'http://e:8001/v1/studio/generate', method: 'POST', body: { captions: 'x', seed: '1' } });
    expect(calls.slice(1).map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET http://e:8001/v1/studio/generate/t1', 'GET http://e:8001/v1/studio/generate/t1',
    ]);
  });

  it('gives the engine\'s words when it refuses the request or the generation fails', async () => {
    const refused = fakeFetch([{ status: 422, body: { detail: 'missing: shift' } }]);
    await expect(runEngineGeneration({}, { apiUrl: 'http://e', pollMs: 1, fetchImpl: refused.fetchImpl }))
      .rejects.toThrow('missing: shift');
    const failed = fakeFetch([{ status: 200, body: { task_id: 't' } }, { status: 200, body: { status: 'failed', error: 'CUDA out of memory' } }]);
    await expect(runEngineGeneration({}, { apiUrl: 'http://e', pollMs: 1, fetchImpl: failed.fetchImpl }))
      .rejects.toThrow('CUDA out of memory');
  });

  it('waits through a few unanswered requests, but not through an engine that lost the task', async () => {
    const blips = fakeFetch([
      { status: 200, body: { task_id: 't' } }, new Error('ECONNRESET'), new Error('ECONNRESET'),
      { status: 200, body: { status: 'succeeded', result } },
    ]);
    expect(await runEngineGeneration({}, { apiUrl: 'http://e', pollMs: 1, fetchImpl: blips.fetchImpl })).toEqual(result);

    const lost = fakeFetch([{ status: 200, body: { task_id: 't' } }, { status: 404, body: { detail: 'unknown task' } }]);
    await expect(runEngineGeneration({}, { apiUrl: 'http://e', pollMs: 1, fetchImpl: lost.fetchImpl }))
      .rejects.toThrow(/engine.*restarted|lost/i);

    const gone = fakeFetch([{ status: 200, body: { task_id: 't' } }, ...Array.from({ length: 5 }, () => new Error('ECONNREFUSED'))]);
    await expect(runEngineGeneration({}, { apiUrl: 'http://e', pollMs: 1, fetchImpl: gone.fetchImpl, maxMissed: 4 }))
      .rejects.toThrow(/no longer answers/);
  });
});
