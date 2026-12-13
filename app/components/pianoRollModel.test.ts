import { describe, expect, it } from 'vitest';
import { Midi } from '@tonejs/midi';
import {
  addNote, cleanShortNotes, historyPush, historyRedo, historyStart, historyUndo, melodyTrackIndex, notesFromMidi,
  notesToMidi, removeNote, updateNote, type RollNote,
} from './pianoRollModel';

function song(): Midi {
  const midi = new Midi();
  const drums = midi.addTrack();
  drums.channel = 9;
  drums.addNote({ midi: 36, time: 0.2, duration: 0.1 });
  const melody = midi.addTrack();
  melody.addNote({ midi: 60, time: 0, duration: 0.5 });
  melody.addNote({ midi: 62, time: 0.5, duration: 0.03 });
  melody.addNote({ midi: 64, time: 1, duration: 0.5 });
  return midi;
}

describe('the piano roll notes', () => {
  it('reads every note and writes them back to their track', () => {
    const midi = song();
    const notes = notesFromMidi(midi);
    expect(notes.map(n => n.id)).toEqual(['n0', 'n1', 'n2', 'n3']);
    expect(notes.map(n => n.midi)).toEqual([60, 36, 62, 64]);
    const out = notesToMidi(notes, midi);
    expect(out.tracks[0].channel).toBe(9);
    expect(out.tracks[1].notes.map(n => n.midi)).toEqual([60, 62, 64]);
  });

  it('changes the pitch by semitones and clamps it', () => {
    const notes = notesFromMidi(song());
    expect(updateNote(notes, 'n0', { midi: 130 })[0].midi).toBe(127);
    expect(updateNote(notes, 'n0', { midi: -3 })[0].midi).toBe(0);
    expect(notes[0].midi).toBe(60); // not mutated
  });

  it('keeps time and length sensible', () => {
    const notes = notesFromMidi(song());
    expect(updateNote(notes, 'n0', { time: -1 })[0].time).toBe(0);
    expect(updateNote(notes, 'n0', { time: 1.234 })[0].time).toBe(1.23);
    expect(updateNote(notes, 'n0', { duration: 0.01 })[0].duration).toBe(0.05);
  });

  it('adds a note and removes one', () => {
    const notes = notesFromMidi(song());
    const { notes: added, id } = addNote(notes, { time: 2, midi: 67 }, 1);
    expect(added).toHaveLength(5);
    expect(notes.some(n => n.id === id)).toBe(false);
    expect(added.find(n => n.id === id)).toMatchObject({ midi: 67, time: 2, duration: 0.25, velocity: 0.8, track: 1 });
    expect(removeNote(added, id)).toHaveLength(4);
  });

  it('cleans the transcription debris', () => {
    const cleaned = cleanShortNotes(notesFromMidi(song()));
    expect(cleaned).toHaveLength(3);
    expect(cleaned.some(n => n.midi === 62)).toBe(false);
  });

  it('the melody track is the first that is not drums', () => {
    expect(melodyTrackIndex(song())).toBe(1);
    expect(melodyTrackIndex(new Midi())).toBe(0);
  });

  it('undo and redo step through the edits', () => {
    const a: RollNote[] = [];
    const b = notesFromMidi(song());
    const c = removeNote(b, 'n0');
    const d = removeNote(b, 'n1');
    let h = historyPush(historyPush(historyStart(a), b), c);
    h = historyUndo(h);
    expect(h.present).toBe(b);
    h = historyRedo(h);
    expect(h.present).toBe(c);
    h = historyPush(historyUndo(h), d);
    expect(h.future).toHaveLength(0);
    expect(historyRedo(h).present).toBe(d);
    expect(historyPush(h, h.present)).toBe(h);
  });
});
