// @vitest-environment node
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { basicPitchPython } from './basicPitchPython.js';

const dir = path.join('/srv', 'studio', 'app', 'server');
const oldVenv = path.join(dir, 'basic-pitch-venv', 'bin', 'python3');
const demucsVenv = path.join(dir, 'demucs-venv', 'bin', 'python3');

describe('basicPitchPython', () => {
  it('uses BASIC_PITCH_PYTHON_PATH when it is set', () => {
    expect(basicPitchPython(dir, '/custom/python', () => true)).toBe('/custom/python');
  });

  it('keeps the old basic-pitch environment while it exists (update without reinstall)', () => {
    expect(basicPitchPython(dir, undefined, (p) => p === oldVenv)).toBe(oldVenv);
  });

  it('otherwise uses the Demucs environment, which now holds basic-pitch', () => {
    expect(basicPitchPython(dir, undefined, () => false)).toBe(demucsVenv);
    expect(basicPitchPython(dir, '', () => false)).toBe(demucsVenv);
  });
});
