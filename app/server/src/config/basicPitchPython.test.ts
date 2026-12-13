// @vitest-environment node
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { basicPitchPythons, convertWithFallback } from './basicPitchPython.js';

const dir = path.join('/srv', 'studio', 'app', 'server');
const engine = path.join('/srv', 'studio', '.venv', 'bin', 'python');
const oldBasicPitch = path.join(dir, 'basic-pitch-venv', 'bin', 'python3');
const oldTools = path.join(dir, 'demucs-venv', 'bin', 'python3');

describe('basicPitchPythons', () => {
  it('tries the engine first, then BASIC_PITCH_PYTHON_PATH, then the old environments', () => {
    expect(basicPitchPythons(dir, engine, '/custom/python', () => true)).toEqual([engine, '/custom/python', oldBasicPitch, oldTools]);
  });

  it('leaves out missing ones and duplicates', () => {
    expect(basicPitchPythons(dir, engine, undefined, (p) => p !== oldBasicPitch)).toEqual([engine, oldTools]);
    expect(basicPitchPythons(dir, engine, engine, () => true)).toEqual([engine, oldBasicPitch, oldTools]);
    expect(basicPitchPythons(dir, engine, '', () => false)).toEqual([]);
  });
});

describe('convertWithFallback', () => {
  it('moves on when basic-pitch cannot be imported or the script gave no answer', async () => {
    for (const code of ['no-basic-pitch', 'no-output']) {
      const seen: string[] = [];
      const result = await convertWithFallback(['engine', 'old'], async (python) => {
        seen.push(python);
        return python === 'engine' ? { success: false, code, error: 'x' } : { success: true, noteCount: 8 };
      });
      expect(seen).toEqual(['engine', 'old']);
      expect(result).toEqual({ success: true, noteCount: 8 });
    }
  });

  it('keeps a real failure, and the last answer when none could convert', async () => {
    const seen: string[] = [];
    const bad = await convertWithFallback(['engine', 'old'], async (python) => { seen.push(python); return { success: false, error: 'Inference failed' }; });
    expect(seen).toEqual(['engine']);
    expect(bad.error).toBe('Inference failed');
    const none = await convertWithFallback(['engine'], async () => ({ success: false, code: 'no-basic-pitch', error: 'x' }));
    expect(none.code).toBe('no-basic-pitch');
    await expect(convertWithFallback([], async () => ({ success: true }))).rejects.toThrow(/install/);
  });
});
