// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// The pipeline child process is not started in unit tests: guard the wiring on the source instead.
describe('pipeline manager in small-card stream mode', () => {
  const source = readFileSync(resolve(__dirname, 'pipeline-manager.ts'), 'utf-8');

  it('asks the engine for the stream mode only when the install chose it', () => {
    expect(source).toContain("import { isCpuMode, isStreamMode } from './hardware-mode.js';");
    expect(source).toMatch(/\.\.\.\(isStreamMode\(\) \? \{ ACESTEP_SMALL_GPU_STREAM: '1' \} : \{\}\)/);
  });
});

// The engine logs through loguru on stderr, which the Studio passes through without reading: a filter on stdout never saw
// the "GPU NOT DETECTED" block. The engine is told instead, and skips the block itself (acestep/gpu_config.py).
describe('pipeline manager in processor mode', () => {
  const source = readFileSync(resolve(__dirname, 'pipeline-manager.ts'), 'utf-8');

  it('tells the engine that the install chose the processor', () => {
    expect(source).toMatch(/\.\.\.\(isCpuMode\(\) \? \{ ACESTEP_CPU_MODE: '1' \} : \{\}\)/);
  });
});

describe('pipeline manager and the VAE', () => {
  const source = readFileSync(resolve(__dirname, 'pipeline-manager.ts'), 'utf-8');

  it('starts the engine with the VAE kept from the Create panel', () => {
    expect(source).toContain("import { readVaeChoice } from './vae-choice.js';");
    expect(source).toContain('ACESTEP_VAE_CHECKPOINT: readVaeChoice(),');
  });
});
