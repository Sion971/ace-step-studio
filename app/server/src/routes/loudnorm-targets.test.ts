// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { parseLoudnormTargets } from './loudnorm.js';

describe('parseLoudnormTargets', () => {
  it('keeps the values asked, 0 dBTP included (a true peak of 0 was turned into -1)', () => {
    expect(parseLoudnormTargets({ targetI: '-16', targetTP: '0', targetLRA: '7' })).toEqual({ targetI: -16, targetTP: 0, targetLRA: 7 });
  });
  it('uses the defaults for a missing, unreadable or out-of-range value (ffmpeg would refuse it)', () => {
    expect(parseLoudnormTargets({})).toEqual({ targetI: -14, targetTP: -1, targetLRA: 11 });
    expect(parseLoudnormTargets({ targetI: 'abc', targetTP: '3', targetLRA: '0' })).toEqual({ targetI: -14, targetTP: -1, targetLRA: 11 });
    expect(parseLoudnormTargets({ targetI: '-80', targetTP: '-10', targetLRA: '60' })).toEqual({ targetI: -14, targetTP: -1, targetLRA: 11 });
    expect(parseLoudnormTargets(undefined)).toEqual({ targetI: -14, targetTP: -1, targetLRA: 11 });
  });
});
