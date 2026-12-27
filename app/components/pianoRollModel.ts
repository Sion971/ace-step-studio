// components/pianoRollModel.ts
//
// The piano roll's notes as plain data, the edits made on them and their undo history. Pure functions: every edit
// returns a new array, so the history can keep the earlier ones as they were.

import { Midi } from '@tonejs/midi';

export interface RollNote { id: string; track: number; midi: number; time: number; duration: number; velocity: number; /** Added or changed by hand: always written on the score. */ edited?: boolean }

export const MIN_NOTE_SECONDS = 0.05;
/** Notes shorter than this are mostly debris of the automatic transcription (basic-pitch). */
export const CLEAN_BELOW_SECONDS = 0.08;
export const NEW_NOTE_SECONDS = 0.25;
const NEW_NOTE_VELOCITY = 0.8;

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Snapped to 10 ms (there is no tempo grid to snap to), never before the start. */
export function snapTime(t: number): number {
  return Math.max(0, round2(t));
}

/** Every note of every track, in time order, with ids "n0", "n1"... */
export function notesFromMidi(midi: Midi): RollNote[] {
  return midi.tracks
    .flatMap((track, index) => track.notes.map(n => ({ track: index, midi: n.midi, time: n.time, duration: n.duration, velocity: n.velocity })))
    .sort((a, b) => a.time - b.time || a.midi - b.midi)
    .map((n, i) => ({ id: `n${i}`, ...n }));
}

/** A new MIDI with the template's tempo, tracks, channels and instruments, holding the notes given. */
export function notesToMidi(notes: RollNote[], template: Midi): Midi {
  const out = new Midi();
  out.header.fromJSON(template.header.toJSON());
  const trackCount = notes.reduce((count, n) => Math.max(count, n.track + 1), Math.max(template.tracks.length, 1));
  for (let i = 0; i < trackCount; i++) {
    const track = out.addTrack();
    const source = template.tracks[i];
    if (source) {
      track.name = source.name;
      track.channel = source.channel;
      track.instrument.number = source.instrument.number;
    }
  }
  for (const n of notes) {
    out.tracks[n.track].addNote({ midi: n.midi, time: n.time, duration: n.duration, velocity: n.velocity });
  }
  return out;
}

export function updateNote(
  notes: RollNote[], id: string, patch: Partial<Pick<RollNote, 'midi' | 'time' | 'duration'>>,
): RollNote[] {
  return notes.map(n => {
    if (n.id !== id) return n;
    const next: RollNote = { ...n, edited: true };
    if (patch.midi !== undefined) next.midi = Math.max(0, Math.min(127, Math.round(patch.midi)));
    if (patch.time !== undefined) next.time = snapTime(patch.time);
    if (patch.duration !== undefined) next.duration = Math.max(MIN_NOTE_SECONDS, round2(patch.duration));
    return next;
  });
}

export function addNote(notes: RollNote[], at: { time: number; midi: number }, track: number): { notes: RollNote[]; id: string } {
  const used = new Set(notes.map(n => n.id));
  let k = notes.length;
  while (used.has(`n${k}`)) k++;
  const id = `n${k}`;
  const note: RollNote = {
    id, track, midi: Math.max(0, Math.min(127, Math.round(at.midi))), time: snapTime(at.time),
    duration: NEW_NOTE_SECONDS, velocity: NEW_NOTE_VELOCITY, edited: true,
  };
  return { notes: [...notes, note], id };
}

export function removeNote(notes: RollNote[], id: string): RollNote[] {
  return notes.filter(n => n.id !== id);
}

export function cleanShortNotes(notes: RollNote[], below = CLEAN_BELOW_SECONDS): RollNote[] {
  return notes.filter(n => n.duration >= below);
}

/** Where a new note goes: the first track that is not drums, or the first track. */
export function melodyTrackIndex(midi: Midi): number {
  const i = midi.tracks.findIndex(t => !t.instrument.percussion && t.channel !== 9);
  return i < 0 ? 0 : i;
}

export interface History { past: RollNote[][]; present: RollNote[]; future: RollNote[][] }

export function historyStart(notes: RollNote[]): History {
  return { past: [], present: notes, future: [] };
}

/** One undo step; an edit that changed nothing (the same array) adds none. */
export function historyPush(h: History, next: RollNote[]): History {
  if (next === h.present) return h;
  return { past: [...h.past, h.present], present: next, future: [] };
}

export function historyUndo(h: History): History {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function historyRedo(h: History): History {
  if (h.future.length === 0) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
