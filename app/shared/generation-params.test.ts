// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generationFields, GENERATION_FIELDS } from './generation-params';

describe('the settings of a generation, listed once', () => {
  it('keeps every known field, whatever its value, and nothing else', () => {
    const body = { ...Object.fromEntries(Object.keys(GENERATION_FIELDS).map((k) => [k, 0])), user_id: 'someone', __proto__x: 1 };
    const kept = generationFields(body);
    expect(Object.keys(kept).sort()).toEqual(Object.keys(GENERATION_FIELDS).sort());
    expect(generationFields({ title: 'a', bpm: undefined, thinking: false })).toEqual({ title: 'a', thinking: false });
  });

  it('is the only list: the route, the engine client and the page read it', () => {
    const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    for (const file of ['server/src/routes/generate.ts', 'server/src/services/acestep.ts', 'services/api.ts', 'types.ts', 'components/generationRequest.ts']) {
      const code = read(file);
      expect(code, file).toContain('shared/generation-params');
      expect(code, file).not.toMatch(/velocityEmaFactor\??:\s*number|velocityEmaFactor,|velocityEmaFactor: params\./);
    }
  });
});
