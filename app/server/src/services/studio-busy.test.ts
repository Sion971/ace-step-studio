// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = {
  generation: false,
  saving: false,
  training: 'idle',
  components: [] as Array<{ state: string }>,
  install: false,
};

vi.mock('./acestep.js', () => ({ hasUnfinishedGeneration: () => state.generation }));
vi.mock('./finished-songs.js', () => ({ songsBeingSaved: () => state.saving }));
vi.mock('./pipeline-manager.js', () => ({ pipelineManager: { getStatus: () => ({ download: { components: state.components } }) } }));
vi.mock('../routes/lora-hub.js', () => ({ loraInstallRunning: () => state.install }));

import { studioIsBusy } from './studio-busy.js';
import { work } from './work.js';

work.watch('training', () => ['starting', 'running'].includes(state.training));

beforeEach(() => {
  Object.assign(state, { generation: false, saving: false, training: 'idle', components: [], install: false });
});

describe('studioIsBusy', () => {
  it('is idle when nothing runs', () => {
    expect(studioIsBusy()).toBe(false);
  });

  it('is busy during a generation, whether running or waiting in the queue (both are unfinished jobs)', () => {
    state.generation = true;
    expect(studioIsBusy()).toBe(true);
  });

  it('is busy while a finished song goes into the library', () => {
    state.saving = true;
    expect(studioIsBusy()).toBe(true);
  });

  it('is busy while anything else works: a merge, a separation, Whisper, a dataset being prepared', () => {
    for (const name of ['tool', 'stems', 'whisper', 'engine', 'cover'] as const) {
      const held = work.begin(name);
      expect(studioIsBusy()).toBe(true);
      held.end();
      expect(studioIsBusy()).toBe(false);
    }
  });

  it('is busy while a LoRA trains, not once it is over', () => {
    for (const s of ['starting', 'running']) {
      state.training = s;
      expect(studioIsBusy()).toBe(true);
    }
    for (const s of ['idle', 'completed', 'error', 'stopped']) {
      state.training = s;
      expect(studioIsBusy()).toBe(false);
    }
  });

  it('is busy while a model is being downloaded, but not for a file that is merely missing', () => {
    state.components = [{ state: 'pending' }, { state: 'done' }];
    expect(studioIsBusy()).toBe(false);
    state.components = [{ state: 'pending' }, { state: 'downloading' }];
    expect(studioIsBusy()).toBe(true);
  });

  it('is busy while a LoRA is being installed from the Hub', () => {
    state.install = true;
    expect(studioIsBusy()).toBe(true);
  });
});
