// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'path';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import os from 'os';
import { transcribeWordsWithWhisper, whisperCommand, whisperModel, whisperSearchDirs } from './whisper.js';

describe('whisperSearchDirs', () => {
  const dirs = whisperSearchDirs({ WHISPER_PATH: '/custom', PATH: `/usr/bin${path.delimiter}/bin` } as NodeJS.ProcessEnv, '/studio');
  it('looks first where the user said, then in the Studio\'s own Python environment, then on the PATH', () => {
    expect(dirs[0]).toBe('/custom');
    expect(dirs).toContain(path.join('/studio', '.venv', process.platform === 'win32' ? 'Scripts' : 'bin'));
    expect(dirs.indexOf(path.join('/studio', '.venv', process.platform === 'win32' ? 'Scripts' : 'bin'))).toBeLessThan(dirs.indexOf('/usr/bin'));
    expect(dirs.slice(-2)).toEqual(['/usr/bin', '/bin']);
  });
  it('works without WHISPER_PATH', () => {
    expect(whisperSearchDirs({ PATH: '/x' } as NodeJS.ProcessEnv, '/studio')[0]).toContain('.venv');
  });
});

describe('whisperModel', () => {
  it('is `small` unless WHISPER_MODEL names another', () => {
    expect(whisperModel({} as NodeJS.ProcessEnv)).toBe('small');
    expect(whisperModel({ WHISPER_MODEL: 'medium' } as NodeJS.ProcessEnv)).toBe('medium');
    expect(whisperModel({ WHISPER_MODEL: '  ' } as NodeJS.ProcessEnv)).toBe('small');
    expect(whisperModel({ WHISPER_MODEL: 'x; rm -rf /' } as NodeJS.ProcessEnv)).toBe('small');
  });
});

describe.skipIf(process.platform === 'win32')('whisperCommand', () => {
  let dir = '';
  beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'whc-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  const put = (...parts: string[]) => { const file = path.join(dir, ...parts); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, ''); return file; };
  const environment = (name: string, bin = 'bin', exe = '') => { put(name, 'pyvenv.cfg'); return { python: put(name, bin, `python${exe}`), whisper: put(name, bin, `whisper${exe}`) }; };

  it("runs Whisper through the Studio's script, with the Python of its environment", () => {
    const linux = environment('venv');
    expect(whisperCommand(linux.whisper, 'linux')).toEqual({ command: linux.python, args: [expect.stringMatching(/whisper_cli\.py$/)] });
    const windows = environment('win', 'Scripts', '.exe');
    expect(whisperCommand(windows.whisper, 'win32').command).toBe(windows.python);
  });
  it('runs the command itself when no Python is beside it', () => {
    const whisper = put('usr', 'whisper');
    expect(whisperCommand(whisper, 'linux')).toEqual({ command: whisper, args: [] });
  });
  it("does not take the system's Python for the one Whisper is in", () => {
    put('usr', 'python');
    const whisper = put('usr', 'whisper');
    expect(whisperCommand(whisper, 'linux')).toEqual({ command: whisper, args: [] });
  });
  it('follows the link pipx makes to the environment of Whisper', () => {
    const real = environment('pipx');
    put('local', 'python');
    const link = path.join(dir, 'local', 'whisper');
    symlinkSync(real.whisper, link);
    expect(whisperCommand(link, 'linux').command).toBe(real.python);
  });
});

// A shell script stands in for whisper.
describe.skipIf(process.platform === 'win32')('a Whisper that ends without a result', () => {
  let dir = '';
  beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'wh-')); mkdirSync(dir, { recursive: true }); });
  afterEach(() => { delete process.env.WHISPER_CMD; rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });
  it('is told in the log, with its reason', async () => {
    const cmd = path.join(dir, 'whisper');
    writeFileSync(cmd, '#!/bin/sh\necho "Skipping input.flac due to RuntimeError: no audio"\nexit 0\n');
    chmodSync(cmd, 0o755);
    process.env.WHISPER_CMD = cmd;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await transcribeWordsWithWhisper(Buffer.from('x'), 'a.flac')).toBeNull();
    expect(warn.mock.calls.flat().map(String).join(' ')).toContain('Skipping input.flac due to RuntimeError: no audio');
  });
});
