// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { en } from './en';
import { fr } from './fr';
import { ja } from './ja';
import { ko } from './ko';
import { ru } from './ru';
import { zh } from './zh';

// The VAE selector under the language model (components/LmSettings.tsx).
const KEYS = ['vaeLabel', 'vaeOfficial', 'vaeScrag', 'vaeHint'] as const;
const languages: Record<string, Record<string, string>> = { en, fr, ja, ko, ru, zh };

describe('texts of the VAE selector', () => {
  for (const [name, table] of Object.entries(languages)) {
    it(`${name} has them, not empty`, () => {
      for (const key of KEYS) {
        expect(typeof table[key], `${name}.${key}`).toBe('string');
        expect(table[key].trim().length, `${name}.${key}`).toBeGreaterThan(0);
      }
    });
  }
  it('the hint is translated, not left as a copy of the English text', () => {
    for (const name of ['fr', 'ja', 'ko', 'ru', 'zh']) expect(languages[name].vaeHint, name).not.toBe(en.vaeHint);
  });
  it('French addresses the user as "vous"', () => {
    for (const key of KEYS) expect(/(?<!\p{L})(tu|ton|ta|tes|toi)(?!\p{L})/iu.test(fr[key]), key).toBe(false);
  });
});
