// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// A training stops the engine (stopForTraining): during a benchmark, the songs still to play would then fail one after the
// other. The training route is too heavy to start here: its guard is read from the source.
describe('starting a training during a benchmark', () => {
  const source = readFileSync(resolve(__dirname, 'training.ts'), 'utf-8');
  it('is refused with a 409 before anything is stopped', () => {
    const start = source.indexOf("router.post('/start'");
    const guard = source.indexOf('benchmarkRunner.isRunning()', start);
    const stop = source.indexOf('stopForTraining()', start);
    expect(guard).toBeGreaterThan(start);
    expect(guard).toBeLessThan(stop);
    expect(source).toContain("code: 'benchmark_running'");
  });
});
