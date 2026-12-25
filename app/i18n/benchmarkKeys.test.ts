// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { en } from './en';
import { fr } from './fr';
import { ja } from './ja';
import { ko } from './ko';
import { ru } from './ru';
import { zh } from './zh';

// The benchmark of the Tools tab (components/BenchmarkTool.tsx).
export const BENCH_KEYS = [
  'benchTitle', 'benchIntro', 'benchCard', 'benchModel', 'benchVae', 'benchSettings', 'benchSongs', 'benchRun', 'benchStop', 'benchStopping',
  'benchProgress', 'benchWaitHint', 'benchReference', 'benchNoReference', 'benchImport', 'benchImportFailed', 'benchCompareWith',
  'benchSong', 'benchLength', 'benchTime', 'benchSpeed', 'benchPeakVram', 'benchGap', 'benchMean', 'benchFailed', 'benchHistory',
  'benchNoRun', 'benchDownload', 'benchFirstAudio', 'benchPasses', 'benchPassesHint', 'benchStages', 'benchStageLm',
  'benchStageDit', 'benchStageVae', 'benchStageOther', 'benchStagesFlashNote', 'benchPeakVramRef', 'benchmarkRunningBusy', 'benchStatusStopped', 'benchStatusRunning', 'benchInstrumental',
] as const;
const languages: Record<string, Record<string, string>> = { en, fr, ja, ko, ru, zh };

describe('texts of the benchmark', () => {
  for (const [name, table] of Object.entries(languages)) {
    it(`${name} has them all, not empty`, () => {
      for (const key of BENCH_KEYS) {
        expect(typeof table[key], `${name}.${key}`).toBe('string');
        expect(table[key].trim().length, `${name}.${key}`).toBeGreaterThan(0);
      }
    });
  }
  it('the progress keeps its markers in every language', () => {
    for (const [name, table] of Object.entries(languages)) {
      expect((table.benchProgress.match(/\{\{\w+\}\}/g) ?? []).sort().join(','), name).toBe('{{n}},{{total}}');
    }
  });
  it('French addresses the user as "vous"', () => {
    for (const key of BENCH_KEYS) expect(/(?<!\p{L})(tu|ton|ta|tes|toi)(?!\p{L})/iu.test(fr[key]), key).toBe(false);
  });
});
