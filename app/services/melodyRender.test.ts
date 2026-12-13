import { describe, expect, it, vi } from 'vitest';
import { Midi } from '@tonejs/midi';
import { encodeWavMono16, isMidiFile, melodyFile, melodyNotes, MelodyError, normalizePeak, notesEnd } from './melodyRender';

function midiWith(notes: { midi: number; time: number; channel?: number }[]): Midi {
  const midi = new Midi();
  for (const n of notes) {
    const track = midi.addTrack();
    if (n.channel !== undefined) track.channel = n.channel;
    track.addNote({ midi: n.midi, time: n.time, duration: 0.4, velocity: 0.8 });
  }
  return midi;
}

describe('melodyNotes', () => {
  it('keeps the melody and skips drums', () => {
    const midi = new Midi();
    const melody = midi.addTrack();
    melody.addNote({ midi: 64, time: 0.5, duration: 0.4 });
    melody.addNote({ midi: 60, time: 0, duration: 0.4 });
    const drums = midi.addTrack();
    drums.channel = 9;
    drums.addNote({ midi: 36, time: 0, duration: 0.1 });
    const notes = melodyNotes(midi);
    expect(notes.map(n => n.midi)).toEqual([60, 64]);
    expect(notes[1].time).toBeCloseTo(0.5, 3);
  });
});

describe('normalizePeak', () => {
  it('lowers a loud render to the peak and leaves a quiet one', () => {
    const loud = normalizePeak(new Float32Array([0, 1.6, -0.8]), 0.89);
    expect(Math.max(...Array.from(loud, Math.abs))).toBeCloseTo(0.89, 5);
    const quiet = new Float32Array([0.1, -0.2]);
    expect(Array.from(normalizePeak(quiet, 0.89))).toEqual(Array.from(quiet));
  });
});

describe('encodeWavMono16', () => {
  it('writes a 44.1 kHz mono 16-bit file', async () => {
    const samples = new Float32Array([0, 0.5, 2.0]);
    const blob = encodeWavMono16(samples, 44100);
    expect(blob.type).toBe('audio/wav');
    const view = new DataView(await blob.arrayBuffer());
    const text = (at: number) => String.fromCharCode(...Array.from({ length: 4 }, (_, i) => view.getUint8(at + i)));
    expect(text(0)).toBe('RIFF');
    expect(text(8)).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(2 * samples.length);
    expect(view.getInt16(44 + 4, true)).toBe(32767); // 2.0 clamped
  });
});

describe('isMidiFile', () => {
  it('knows a MIDI file by its name or its type', () => {
    expect(isMidiFile(new File([], 'a.MID'))).toBe(true);
    expect(isMidiFile(new File([], 'b.midi'))).toBe(true);
    expect(isMidiFile(new File([], 'x', { type: 'audio/midi' }))).toBe(true);
    expect(isMidiFile(new File([], 'c.wav', { type: 'audio/wav' }))).toBe(false);
  });
});

describe('melodyFile', () => {
  const render = vi.fn(async () => new Float32Array(10));

  it('names the file after the melody', async () => {
    const file = await melodyFile(midiWith([{ midi: 60, time: 0 }]), 'Chant', 'mélodie', render);
    expect(file.name).toBe('Chant (mélodie).wav');
    expect(file.type).toBe('audio/wav');
  });

  it('refuses what it cannot sing', async () => {
    render.mockClear();
    await expect(melodyFile(midiWith([{ midi: 36, time: 0, channel: 9 }]), 'D', 'm', render)).rejects.toMatchObject({ code: 'NO_NOTES' });
    await expect(melodyFile(midiWith([{ midi: 60, time: 600 }]), 'L', 'm', render)).rejects.toMatchObject({ code: 'TOO_LONG' });
    await expect(melodyFile(new ArrayBuffer(4), 'B', 'm', render)).rejects.toBeInstanceOf(MelodyError);
    await expect(melodyFile(new ArrayBuffer(4), 'B', 'm', render)).rejects.toMatchObject({ code: 'BAD_MIDI' });
    expect(render).not.toHaveBeenCalled();
  });
});

describe('notesEnd', () => {
  it('finds the end of a very long transcription without running out of stack', () => {
    // Math.max(...list) passes every value as an argument: a few hundred thousand of them overflow the stack.
    const notes = Array.from({ length: 600_000 }, (_, i) => ({ time: i * 0.01, duration: 0.05 }));
    expect(notesEnd(notes)).toBeCloseTo(599_999 * 0.01 + 0.05, 6);
    expect(notesEnd([])).toBe(0);
  });
});
