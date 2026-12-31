// services/quantization-switch.ts
//
// The INT8 quantization can be switched off from the LoRA panel (a LoRA does not load on a quantized model), and the engine
// keeps it off when the model changes. One case needs it back: an XL model in normal mode on a small card, which does not fit
// without it and takes no LoRA there anyway.
import { loraNeedsStreamMode } from './hardware-mode.js';

let switchedOff = false;

/** After the switch of the LoRA panel changed the quantization, or once it is back. */
export function noteQuantizationSwitch(enabled: boolean): void {
  switchedOff = !enabled;
}

export const isQuantizationSwitchedOff = (): boolean => switchedOff;

/** What a change to this model says of the quantization: on again when it cannot do without, else nothing. */
export function quantizationForModel(model: string): { quantization?: true } {
  return switchedOff && loraNeedsStreamMode(model) ? { quantization: true } : {};
}
