// @vitest-environment node
// After a training the engine comes back as it was: its models, its LoRA, its quantization. It started with those of the launch, and
// the LoRA was said to be loaded while the songs came out without it.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pipeline = vi.hoisted(() => {
  const p = { state: 'stopped', stopped: null as string | null, asked: [] as object[],
    start: vi.fn(async (models: object) => { p.asked.push(models); }), getStatus: () => ({ state: p.state }), stoppedFor: () => p.stopped, onRestart: vi.fn() };
  return p;
});
vi.mock('./pipeline-manager.js', () => ({ pipelineManager: pipeline }));
const engine = vi.hoisted(() => ({ load: vi.fn(async (_path: string) => '✅ loaded'), setScale: vi.fn(async (_n: number) => '✅'), setEnabled: vi.fn(async (_b: boolean) => '✅') }));
vi.mock('./engine-service.js', () => ({ engineLora: engine }));

const { bringEngineBack } = await import('./engine-return.js');
const { loaded } = await import('./loaded-models.js');
const { loraState, setLoraState } = await import('./lora-state.js');
const { noteQuantizationSwitch } = await import('./quantization-switch.js');
const { isModelSwitching } = await import('./model-switch.js');

beforeEach(() => {
  vi.clearAllMocks();
  pipeline.asked = [];
  Object.assign(pipeline, { state: 'ready', stopped: null });
  Object.assign(loaded, { dit: 'acestep-v15-base', lm: 'acestep-5Hz-lm-1.7B', lmBackend: 'vllm' });
  noteQuantizationSwitch(true);
  setLoraState({ loaded: true, active: false, scale: 0.6, path: './lora_output/rap' });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('the engine after a training', () => {
  it('starts with the models it had, then takes its LoRA back at its strength; the songs wait for it', async () => {
    let waited = false;
    engine.load.mockImplementationOnce(async () => { waited = isModelSwitching(); return '✅ loaded'; });
    await bringEngineBack();
    expect(pipeline.asked).toEqual([{ dit: 'acestep-v15-base', lm: 'acestep-5Hz-lm-1.7B', lmBackend: 'vllm', isQuantizationOff: false }]);
    expect(engine.load).toHaveBeenCalledWith('./lora_output/rap');
    expect(engine.setScale).toHaveBeenCalledWith(0.6);
    expect(engine.setEnabled).toHaveBeenCalledWith(false);
    expect([waited, isModelSwitching()]).toEqual([true, false]);
    expect(loraState.loaded).toBe(true);
  });

  it('keeps the quantization off when it was, or the LoRA would be refused', async () => {
    noteQuantizationSwitch(false);
    await bringEngineBack();
    expect(pipeline.asked).toMatchObject([{ isQuantizationOff: true }]);
  });

  it('a LoRA it does not take back is no longer said to be loaded', async () => {
    engine.load.mockResolvedValueOnce('❌ LoRA path not found: x');
    await bringEngineBack();
    expect(loraState.loaded).toBe(false);
  });

  it('another training starts meanwhile: the LoRA waits for the next return, and no song is held', async () => {
    Object.assign(pipeline, { state: 'stopped', stopped: 'training' });
    await bringEngineBack();
    expect(engine.load).not.toHaveBeenCalled();
    expect([loraState.loaded, isModelSwitching()]).toEqual([true, false]);
  });

  it('an engine that does not start does not hold the songs for ever', async () => {
    Object.assign(pipeline, { state: 'error', stopped: 'failed' });
    await bringEngineBack();
    expect(engine.load).not.toHaveBeenCalled();
    expect(isModelSwitching()).toBe(false);
  });
});
