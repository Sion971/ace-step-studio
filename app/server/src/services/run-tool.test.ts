// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { runTool, toolFailure, withNoStdin } from './run-tool.js';

const node = process.execPath;

describe('runTool', () => {
  it('adds -nostdin to ffmpeg only, once', () => {
    expect(withNoStdin('ffmpeg', ['-i', 'a.wav'])).toEqual(['-nostdin', '-i', 'a.wav']);
    expect(withNoStdin('/usr/bin/ffmpeg', ['-nostdin', '-y'])).toEqual(['-nostdin', '-y']);
    expect(withNoStdin('C:\\tools\\ffmpeg.exe', ['-y'])).toEqual(['-nostdin', '-y']);
    expect(withNoStdin('python', ['x.py'])).toEqual(['x.py']);
    expect(withNoStdin('ffprobe', ['-v', 'error'])).toEqual(['-v', 'error']);
  });

  it('gives back the output and the exit code', async () => {
    const r = await runTool(node, ['-e', 'process.stdout.write("ok"); process.stderr.write("warn"); process.exit(3)']);
    expect(r).toMatchObject({ code: 3, stdout: 'ok', stderr: 'warn', timedOut: false });
    expect(toolFailure('ffmpeg', r)).toBe('ffmpeg failed (code 3): warn');
  });

  it('kills a tool that does not finish in time', async () => {
    const started = Date.now();
    const r = await runTool(node, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 300 });
    expect(r.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(toolFailure('ffmpeg', r, 300)).toBe('ffmpeg stopped after 0 s without finishing');
  });

  it('closes stdin: a tool reading it ends instead of waiting', async () => {
    const r = await runTool(node, ['-e', 'process.stdin.resume(); process.stdin.on("end", () => { console.log("eof"); })'], { timeoutMs: 5000 });
    expect(r.timedOut).toBe(false);
    expect(r.stdout.trim()).toBe('eof');
  });

  it('stops on cancel', async () => {
    const ctrl = new AbortController();
    const p = runTool(node, ['-e', 'setInterval(() => {}, 1000)'], { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 100);
    expect((await p).aborted).toBe(true);
  });

  it('rejects when the tool cannot be started', async () => {
    await expect(runTool('/no/such/tool-xyz', [])).rejects.toThrow('could not be started');
  });
});
