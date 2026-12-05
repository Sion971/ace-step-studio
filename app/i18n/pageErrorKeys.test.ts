// @vitest-environment node
// The page area's error message and the piano roll's (components/PageErrorBoundary.tsx) and the lost generation message (useGenerationJobs) exist
// in every language: a missing one would show English to the five others.
import { describe, it, expect } from 'vitest';
import { en } from './en';
import { fr } from './fr';
import { ja } from './ja';
import { ko } from './ko';
import { ru } from './ru';
import { zh } from './zh';

const KEYS = ['pageLoadFailedTitle', 'pageLoadFailedBody', 'reloadPage', 'jobTrackingLost', 'pianoRollLoadFailedTitle', 'pianoRollLoadFailedBody'] as const;

describe('page error and lost generation keys', () => {
  for (const [name, dict] of Object.entries({ en, fr, ja, ko, ru, zh })) {
    it(`are in ${name}`, () => {
      for (const k of KEYS) expect((dict as Record<string, string>)[k], `${name}.${k}`).toBeTruthy();
    });
  }
});
