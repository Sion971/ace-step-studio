import { describe, expect, it } from 'vitest';
import { keyShiftSemitones, tempoRatio } from './mashup';

describe('keyShiftSemitones', () => {
  it('moves B to A by the smallest step', () => {
    expect(keyShiftSemitones('C major', 'D major')).toBe(2);
    expect(keyShiftSemitones('C major', 'A major')).toBe(-3);
    expect(keyShiftSemitones('B major', 'C major')).toBe(1);
    expect(keyShiftSemitones('F# major', 'C major')).toBe(-6);
  });
  it('compares minor keys through their relative major', () => {
    expect(keyShiftSemitones('C major', 'A minor')).toBe(0);
    expect(keyShiftSemitones('E minor', 'A minor')).toBe(5); // G major to C major: up 5 rather than down 7
    expect(keyShiftSemitones('Eb minor', 'E♭ minor')).toBe(0);
    expect(keyShiftSemitones('E♭ major', 'C# minor')).toBe(1);
  });
  it('gives nothing for an unknown key', () => {
    expect(keyShiftSemitones('', 'C major')).toBeNull();
    expect(keyShiftSemitones('C major', 'Auto')).toBeNull();
    expect(keyShiftSemitones(undefined, 'C major')).toBeNull();
  });
});

describe('tempoRatio', () => {
  it('brings B to A', () => {
    expect(tempoRatio(120, 92)).toBeCloseTo(1.3043, 3);
    expect(tempoRatio(90, 100)).toBeCloseTo(0.9, 5);
  });
  it('follows at half or double time when that is closer', () => {
    expect(tempoRatio(140, 72)).toBeCloseTo(140 / 144, 5);
    expect(tempoRatio(70, 128)).toBeCloseTo(140 / 128, 5);
  });
  it('gives nothing without both tempos', () => {
    expect(tempoRatio(120, 0)).toBeNull();
    expect(tempoRatio(undefined, 100)).toBeNull();
  });
});
