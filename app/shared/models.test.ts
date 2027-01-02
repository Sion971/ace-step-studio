// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIT_MODEL, DIT_MODEL_IDS, DIT_MODELS, isPureBaseModel, isTurboModel, LM_MODEL_IDS, LM_MODELS, modelFolder, sizeLabel, sameKind } from './models';
import { getModelDisplayName, MODEL_INFO } from '../utils/modelNames';
import { en } from '../i18n/en';
import { buildPlan } from '../server/src/services/download-tracker.js';
import { STUDIO_MODELS } from '../server/src/services/lora-compat.js';
import { LISTED_DIT_MODELS, MODEL_DOWNLOADS } from '../server/src/services/model-downloads.js';
import { baseModelFor } from '../server/src/services/training-info.js';

describe('the models, described once', () => {
  it('every part of the Studio knows every one of them', () => {
    for (const id of DIT_MODEL_IDS) {
      expect(LISTED_DIT_MODELS, id).toContain(id);
      expect(MODEL_DOWNLOADS[id].repo, id).toMatch(/^[\w.-]+\/[\w.-]+$/);
      expect(MODEL_INFO[id].steps, id).toBeGreaterThan(0);
      expect(MODEL_INFO[id].vramMin, id).toBe(STUDIO_MODELS[id].vramMin);
      expect((en as Record<string, string>)[MODEL_INFO[id].descKey], id).toBeTruthy();
      expect(getModelDisplayName(id), id).toBe(DIT_MODELS[id].name);
    }
  });

  it('the first launch knows the size of whatever it fetches, the merges included', () => {
    for (const id of [...DIT_MODEL_IDS, ...LM_MODEL_IDS]) {
      const parts = buildPlan({ defaultModel: id, initLlm: true, lmModel: id, checkpointsDir: '/nowhere' });
      for (const part of parts) expect(part.expectedBytes, part.id).toBeGreaterThan(1e9);
    }
  });

  it('the repositories agree with those of the engine, which fetches a missing model itself', () => {
    const engine = readFileSync(new URL('../../ACE-Step-1.5/acestep/model_downloader.py', import.meta.url), 'utf8');
    const registry = engine.slice(engine.indexOf('SUBMODEL_REGISTRY'));
    for (const [id, { repo, folder, include }] of [...Object.entries(DIT_MODELS), ...Object.entries(LM_MODELS)] as Array<[string, { repo: string; folder?: string; include?: string }]>) {
      const there = new RegExp(`"${id.replace(/[.]/g, '\\.')}": "([^"]+)"`).exec(registry);
      if (there && !folder && !include) expect(there[1], id).toBe(repo);
    }
  });

  it('a training variant names its model', () => {
    expect(baseModelFor('xl_base')).toBe('acestep-v15-xl-base');
    expect(baseModelFor('turbo')).toBe('acestep-v15-turbo');
  });

  it('says what a model can do from its name, made by the user included', () => {
    expect(isTurboModel('acestep-v15-xl-turbo-bf16')).toBe(true);
    expect(isTurboModel('acestep-v15-xl-merge-sft-turbo')).toBe(false);
    expect(isPureBaseModel('my-Base-fp16')).toBe(true);
    expect(isPureBaseModel('acestep-v15-merge-base-turbo30')).toBe(false);
    expect(modelFolder('marcorez8/acestep-v15-xl-turbo-bf16')).toBe('acestep-v15-xl-turbo-bf16');
    expect(DIT_MODEL_IDS).toContain(DEFAULT_DIT_MODEL);
    expect(sizeLabel({ bytes: 9_975_000_000, approx: false })).toBe('10 GB');
    expect(sizeLabel({ bytes: 18_800_000_000, approx: true })).toBe('~18.8 GB');
  });

  it('no other file of the app writes the list again', () => {
    for (const file of ['components/ModelMenu.tsx', 'utils/modelNames.ts', 'server/src/routes/models.ts', 'server/src/services/installed-models.ts', 'server/src/services/model-download-run.ts', 'server/src/services/model-downloads.ts',
      'server/src/services/lora-compat.ts', 'server/src/services/download-tracker.ts', 'server/src/services/training-info.ts', 'components/useEngineModel.ts', 'server/src/config/index.ts']) {
      const code = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect((code.match(/'(?:\w+\/)?acestep-v15-/g) ?? []).length, file).toBeLessThanOrEqual(1);
    }
  });
});

describe('sameKind: a name typed for a new model', () => {
  it('keeps what the Studio reads in the names', () => {
    expect(sameKind('my-mix', 'merge')).toBe('my-mix-merge');
    expect(sameKind('my-turbo-mix', 'merge')).toBe('my-turbo-mix-merge'); // was run as a Turbo, without CFG
    expect(sameKind('a-merge-b', 'merge')).toBe('a-merge-b');
    expect(sameKind('zouk', 'acestep-v15-xl-turbo')).toBe('zouk-turbo'); // was run with the steps and the CFG of a Base
    expect(sameKind('zouk', 'acestep-v15-xl-base')).toBe('zouk-base'); // Lego, Extract and Complete
    expect(sameKind('zouk', 'acestep-v15-xl-sft')).toBe('zouk');
    expect(sameKind('zouk', 'a-merge-turbo-a0.50')).toBe('zouk-merge');
    expect(sameKind('turbo-zouk', 'acestep-v15-xl-sft')).toBe('turbo-zouk-merge'); // neither a Turbo nor a pure Base
    expect(sameKind('', 'merge')).toBe('');
  });
});
