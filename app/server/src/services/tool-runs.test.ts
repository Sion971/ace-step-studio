// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ToolRun } from './tool-runs.js';
import { work } from './work.js';

const node = (code: string): [string, string[]] => [process.execPath, ['-e', code]];
const say = (...events: object[]) => events.map((e) => `console.log(${JSON.stringify(JSON.stringify(e))});`).join('');
const over = async (run: ToolRun) => {
  for (let i = 0; i < 500 && run.status().status === 'running'; i++) await new Promise((r) => setTimeout(r, 10));
  return run.status();
};

describe('a tool of the Tools tab', () => {
  it('gives its whole log once, and its progress apart', async () => {
    const run = new ToolRun('t');
    expect(run.status()).toEqual({ status: 'idle' });
    run.start(...node(say({ event: 'status', message: 'loading' }, ...Array.from({ length: 150 }, (_, i) => ({ event: 'tensor_progress', current: i })), { event: 'done' })));
    expect(run.status().status).toBe('running');
    expect(work.has('tool')).toBe(true);
    const end = await over(run);
    expect(end).toMatchObject({ status: 'done', error: null, lastEvent: { event: 'done' } });
    expect(end.events).toEqual([{ event: 'status', message: 'loading' }, { event: 'done' }]);
    expect(work.has('tool')).toBe(false);
    run.reset();
    expect(run.status()).toEqual({ status: 'idle' });
  });

  it('says why it failed, in the words of the tool', async () => {
    const run = new ToolRun('t');
    run.start(...node(`${say({ event: 'error', message: 'made for another model' })}process.exitCode = 1;`));
    expect(await over(run)).toMatchObject({ status: 'error', error: 'made for another model' });
    run.start(...node('process.exit(3)'));
    expect(await over(run)).toMatchObject({ status: 'error', error: 'Process exited with code 3' });
    run.start('/no/such/program', []);
    expect((await over(run)).error).toMatch(/ENOENT/);
  });

  it('is refused while it runs; stopped, it says so, and its late end does not touch the next one', async () => {
    const run = new ToolRun('t');
    run.start(...node("process.on('SIGTERM', () => setTimeout(() => process.exit(1), 300)); console.log('{}'); setInterval(() => {}, 1000)"));
    for (let i = 0; i < 500 && !run.status().lastEvent; i++) await new Promise((r) => setTimeout(r, 10));
    expect(() => run.start(...node(''))).toThrow(/already/);
    run.stop();
    expect(run.status()).toMatchObject({ status: 'error', cancelled: true });
    let isGone = false;
    const gone = run.gone().then(() => { isGone = true; });
    await new Promise((r) => setTimeout(r, 50));
    expect(isGone).toBe(false);
    run.start(...node('setTimeout(() => {}, 900)'));
    await new Promise((r) => setTimeout(r, 600));
    await gone;
    expect(run.status()).toMatchObject({ status: 'running', error: null });
    expect(await over(run)).toMatchObject({ status: 'done' });
  });
});
