import { describe, expect, it } from 'vitest';
import type { RollNote } from './pianoRollModel';
import {
  dragMode, dragResult, hitTest, initialView, pitchToY, rowHeight, timeToX, xToTime, yToPitch, zoomAround, type RollView,
} from './pianoRollView';

const v: RollView = { startTime: 10, pxPerSec: 50, minPitch: 48, maxPitch: 72, width: 1000, height: 500 };
const note: RollNote = { id: 'n0', track: 0, midi: 60, time: 12, duration: 1, velocity: 0.8 };

describe('the piano roll view', () => {
  it('maps time and pitch both ways', () => {
    expect(rowHeight(v)).toBe(20);
    expect(timeToX(v, 12)).toBe(100);
    expect(xToTime(v, 100)).toBe(12);
    expect(pitchToY(v, 72)).toBe(0);
    expect(pitchToY(v, 48)).toBe(480);
    expect(yToPitch(v, 485)).toBe(48);
    expect(yToPitch(v, -50)).toBe(72);
  });

  it('starts with about 20 seconds in view', () => {
    expect(initialView(1000, 400, [48, 72])).toMatchObject({ pxPerSec: 50, startTime: 0, minPitch: 48, maxPitch: 72 });
  });

  it('zooms around the pointer and stays in range', () => {
    const z = zoomAround(v, 2, 100);
    expect(z.pxPerSec).toBe(100);
    expect(xToTime(z, 100)).toBeCloseTo(12, 6);
    expect(zoomAround(v, 100, 0).pxPerSec).toBe(400);
    expect(zoomAround({ ...v, startTime: 0 }, 0.5, 0).startTime).toBe(0);
    expect(zoomAround(v, 0.001, 500).pxPerSec).toBe(10);
  });

  it('finds the note or its right edge under the pointer', () => {
    const top = pitchToY(v, 60);
    expect(hitTest([note], v, 120, top + 5)).toEqual({ id: 'n0', part: 'body' });
    expect(hitTest([note], v, 147, top + 5)).toEqual({ id: 'n0', part: 'edge' });
    expect(hitTest([note], v, 300, 5)).toBeNull();
  });

  it('locks the drag direction after 4 px', () => {
    expect(dragMode('body', 2, 1, false)).toBeNull();
    expect(dragMode('body', 1, 10, false)).toBe('pitch');
    expect(dragMode('body', 10, 1, false)).toBe('time');
    expect(dragMode('body', 5, 5, true)).toBe('free');
    expect(dragMode('edge', 10, 0, false)).toBe('resize');
  });

  it('a vertical drag changes only the pitch', () => {
    const [moved] = dragResult([note], 'n0', 'pitch', note, 30, -40, v);
    expect(moved).toMatchObject({ midi: 62, time: 12 });
  });

  it('drags clamp at the edges of the music', () => {
    // Kept inside the rows shown: a note pushed past them would vanish and could not be grabbed again.
    expect(dragResult([note], 'n0', 'pitch', note, 0, 10000, v)[0].midi).toBe(48);
    expect(dragResult([note], 'n0', 'free', note, 0, -10000, v)[0].midi).toBe(72);
    expect(dragResult([note], 'n0', 'time', note, -100000, 0, v)[0].time).toBe(0);
    expect(dragResult([note], 'n0', 'resize', note, -1000, 0, v)[0].duration).toBe(0.05);
  });
});
