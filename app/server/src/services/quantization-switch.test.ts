// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteQuantizationSwitch, quantizationForModel } from './quantization-switch.js';

// The engine now keeps the quantization switched off for a LoRA when the model changes. On a card of 8 GB in normal mode an
// XL model does not fit without it, and takes no LoRA anyway: there it comes back, as it did when the engine page forgot.
describe('the quantization switched off for a LoRA, then another model', () => {
  beforeEach(() => { vi.stubEnv('HW_MODE', 'gpu'); vi.stubEnv('HW_VRAM_TORCH_MIB', '7800'); noteQuantizationSwitch(true); });
  afterEach(() => vi.unstubAllEnvs());

  it('stays off for a model that takes the LoRA', () => {
    noteQuantizationSwitch(false);
    expect(quantizationForModel('acestep-v15-turbo')).toEqual({});
  });
  it('comes back for an XL model on a small card', () => {
    noteQuantizationSwitch(false);
    expect(quantizationForModel('acestep-v15-xl-turbo-bf16')).toEqual({ quantization: true });
  });
  it('is left alone when nobody switched it off (an engine started without it), or on a larger card', () => {
    expect(quantizationForModel('acestep-v15-xl-turbo-bf16')).toEqual({});
    noteQuantizationSwitch(false);
    vi.stubEnv('HW_VRAM_TORCH_MIB', '16000');
    expect(quantizationForModel('acestep-v15-xl-turbo-bf16')).toEqual({});
  });
});
