// components/pianoRollView.ts
//
// Where things are on the piano roll's canvas: time to x and pitch to y (one row per semitone, high notes at the
// top), what lies under the pointer, and what a drag does to a note. Pure functions, so the editor's gestures can be
// tested without a canvas.

import { updateNote, type RollNote } from './pianoRollModel';

export interface RollView { startTime: number; pxPerSec: number; minPitch: number; maxPitch: number; width: number; height: number }

export const MIN_PX_PER_SEC = 10;
export const MAX_PX_PER_SEC = 400;
/** The time the roll shows when it opens: enough to read a phrase, small enough to grab a note. */
export const DEFAULT_VIEW_SECONDS = 20;
/** A drag decides between pitch and time after this many pixels. */
const DRAG_LOCK_PX = 4;
/** A press this close to a note's right end grabs its end, to change its length. */
const EDGE_PX = 6;

const clampZoom = (px: number) => Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, px));

export function initialView(width: number, height: number, pitchRange: [number, number]): RollView {
  return {
    startTime: 0, pxPerSec: clampZoom(width / DEFAULT_VIEW_SECONDS),
    minPitch: pitchRange[0], maxPitch: pitchRange[1], width, height,
  };
}

export function rowHeight(v: RollView): number {
  return v.height / (v.maxPitch - v.minPitch + 1);
}

export function timeToX(v: RollView, t: number): number {
  return (t - v.startTime) * v.pxPerSec;
}

export function xToTime(v: RollView, x: number): number {
  return v.startTime + x / v.pxPerSec;
}

/** The top of the pitch's row. */
export function pitchToY(v: RollView, midi: number): number {
  return (v.maxPitch - midi) * rowHeight(v);
}

export function yToPitch(v: RollView, y: number): number {
  const pitch = v.maxPitch - Math.floor(y / rowHeight(v));
  return Math.max(v.minPitch, Math.min(v.maxPitch, pitch));
}

/** Zoomed by `factor`, the time under `anchorX` staying where it is. */
export function zoomAround(v: RollView, factor: number, anchorX: number): RollView {
  const anchorTime = xToTime(v, anchorX);
  const pxPerSec = clampZoom(v.pxPerSec * factor);
  return { ...v, pxPerSec, startTime: Math.max(0, anchorTime - anchorX / pxPerSec) };
}

export function visibleNotes(notes: RollNote[], v: RollView): RollNote[] {
  const end = xToTime(v, v.width);
  return notes.filter(n => n.time + n.duration >= v.startTime && n.time <= end && n.midi >= v.minPitch && n.midi <= v.maxPitch);
}

export type Hit = { id: string; part: 'body' | 'edge' } | null;

/** The note under the pointer (the one drawn last when they overlap), and whether its right end was grabbed. */
export function hitTest(notes: RollNote[], v: RollView, x: number, y: number): Hit {
  const row = rowHeight(v);
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    const top = pitchToY(v, n.midi);
    if (y < top || y >= top + row) continue;
    const left = timeToX(v, n.time);
    const right = Math.max(left + 2, timeToX(v, n.time + n.duration));
    if (x < left || x > right) continue;
    return { id: n.id, part: right - x <= EDGE_PX ? 'edge' : 'body' };
  }
  return null;
}

export type DragMode = 'pitch' | 'time' | 'free' | 'resize';

/** What a drag does, once it has moved far enough to tell: the main direction only, unless Shift is held. */
export function dragMode(part: 'body' | 'edge', dx: number, dy: number, shift: boolean): DragMode | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_LOCK_PX) return null;
  if (part === 'edge') return 'resize';
  if (shift) return 'free';
  return Math.abs(dy) >= Math.abs(dx) ? 'pitch' : 'time';
}

/** The notes with `origin` moved by the drag (dx, dy in pixels since the press). */
export function dragResult(
  notes: RollNote[], id: string, mode: DragMode, origin: RollNote, dx: number, dy: number, v: RollView,
): RollNote[] {
  // Kept inside the rows shown: a note pushed past them would vanish and could not be grabbed again.
  const pitch = Math.max(v.minPitch, Math.min(v.maxPitch, origin.midi - Math.round(dy / rowHeight(v))));
  const seconds = dx / v.pxPerSec;
  switch (mode) {
    case 'pitch': return updateNote(notes, id, { midi: pitch });
    case 'time': return updateNote(notes, id, { time: origin.time + seconds });
    case 'free': return updateNote(notes, id, { midi: pitch, time: origin.time + seconds });
    case 'resize': return updateNote(notes, id, { duration: origin.duration + seconds });
  }
}
