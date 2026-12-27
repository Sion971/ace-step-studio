// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { blockedFileHint, findBlockedFile, windowsBlockHint } from './windows-block-hint.js';

const folder = 'C:\\Users\\me\\ace-step-studio';

describe('help printed when Windows refuses to start the engine', () => {
  it('explains spawn UNKNOWN on Windows and names the exclusion command', () => {
    const hint = windowsBlockHint(new Error('spawn UNKNOWN'), folder, 'win32');
    expect(hint).toContain('Smart App Control');
    expect(hint).toContain('Add-MpPreference -ExclusionPath');
    expect(hint).toContain('ace-step-studio');
  });

  it('also reads the error code', () => {
    expect(windowsBlockHint({ code: 'UNKNOWN', message: 'spawn failed' }, folder, 'win32')).not.toBeNull();
  });

  it('stays silent for other errors and on other systems', () => {
    expect(windowsBlockHint(new Error('Python not found: x'), folder, 'win32')).toBeNull();
    expect(windowsBlockHint(new Error('spawn UNKNOWN'), folder, 'linux')).toBeNull();
    expect(windowsBlockHint(null, folder, 'win32')).toBeNull();
  });
});

describe('the native file Windows refuses', () => {
  const dll = `${folder}\\.venv\\Lib\\site-packages\\torch\\lib\\c10.dll`;
  const answer = (code: number, stdout: string) => vi.fn(async () => ({ code, stdout, stderr: '', timedOut: false, aborted: false }));

  it('is named with the steps, waiting first', () => {
    const hint = blockedFileHint({ module: 'torch', files: [dll], exact: true }, folder);
    expect(hint).toContain(dll);
    expect(hint.indexOf('run.bat')).toBeGreaterThan(0);
    expect(hint.indexOf('run.bat')).toBeLessThan(hint.indexOf('Add-MpPreference'));
    expect(hint).not.toContain('dependances');
  });

  it('says when it may be a file that this one needs', () => {
    expect(blockedFileHint({ module: 'torch', files: [dll], exact: false }, folder)).toContain('dependances');
  });

  it('comes from the last line of the check, on Windows only', async () => {
    const blocked = { module: 'torch', files: [dll], exact: true };
    const run = answer(3, `a warning\n${JSON.stringify(blocked)}\r\n`);
    expect(await findBlockedFile('python.exe', folder, 'win32', run)).toEqual(blocked);
    expect(await findBlockedFile('python.exe', folder, 'linux', run)).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('is null when the check finds nothing or says nothing readable', async () => {
    expect(await findBlockedFile('python.exe', folder, 'win32', answer(0, ''))).toBeNull();
    expect(await findBlockedFile('python.exe', folder, 'win32', answer(1, 'Traceback'))).toBeNull();
    expect(await findBlockedFile('python.exe', folder, 'win32', answer(3, 'not json'))).toBeNull();
  });
});
