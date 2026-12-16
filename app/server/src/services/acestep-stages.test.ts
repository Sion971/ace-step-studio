// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseStageTimes } from './acestep.js';

// The engine's generation info (acestep/ui/gradio/events/results/generation_info.py) gives the LM phase and the DiT phase, the
// audio decoding (VAE) being part of the DiT phase and named on its own line. The benchmark shows the three.
describe('the stage times of a generation', () => {
  const info = '**🎵 Total generation time (1 song): 29.50s**\n- 29.50s per song\n- LM phase (1 song): 20.00s\n- DiT phase (1 song): 9.50s\n- VAE decode (1 song): 3.25s';

  it('splits the DiT phase into diffusion and audio decoding', () => {
    expect(parseStageTimes(info)).toEqual({ lmSeconds: 20, ditSeconds: 6.25, vaeSeconds: 3.25 });
  });

  it('keeps the DiT phase whole when the engine does not name the decoding (an older engine)', () => {
    expect(parseStageTimes('- LM phase (1 song): 4.00s\n- DiT phase (1 song): 9.50s')).toEqual({ lmSeconds: 4, ditSeconds: 9.5 });
  });

  it('gives nothing without the block (no language model, no time)', () => {
    expect(parseStageTimes(undefined)).toBeUndefined();
    expect(parseStageTimes('BPM: 120')).toBeUndefined();
  });
});
