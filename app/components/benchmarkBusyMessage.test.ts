// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// During a benchmark the server refuses a generation (or a lyrics realignment) with code benchmark_running: the Create panel and
// the song panel say why in the user's language, as they do for a training (they showed the server's English text).
describe('a request refused during a benchmark', () => {
  const read = (f: string) => readFileSync(path.resolve(process.cwd(), 'components', f), 'utf-8');
  it('is explained in the user language where a training refusal is', () => {
    expect(read('useGenerationJobs.ts')).toMatch(/code === 'benchmark_running'\) \{\s*showToast\(t\('benchmarkRunningBusy'\), 'error'\)/);
    expect(read('useGenerationJobs.ts')).toMatch(/code === 'queue_full'\) \{\s*showToast\(t\('queueFull'\), 'error'\)/);
    expect(read('RightSidebar.tsx')).toContain("code === 'benchmark_running' ? t('benchmarkRunningBusy')");
  });
});
