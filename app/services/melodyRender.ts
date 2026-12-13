// services/melodyRender.ts
//
// MIDI notes made into an audio guide for a cover ("Sing a melody"). ACE-Step has no score input, but a cover of the
// melody played on a soft synth, at a low cover strength, sings the user's lyrics on that melody (a listening test,
// December 2026). The audio is made in the browser, mono 44.1 kHz 16-bit WAV, small enough for the 50 MB import limit.

import { Midi } from '@tonejs/midi';

export interface MelodyNote { midi: number; time: number; duration: number; velocity: number }

export const MELODY_SAMPLE_RATE = 44100;
/** About 48 MB of WAV: longer would not fit under the 50 MB import limit. */
export const MELODY_MAX_SECONDS = 540;

export type MelodyErrorCode = 'NO_NOTES' | 'TOO_LONG' | 'BAD_MIDI';

export class MelodyError extends Error {
  constructor(public readonly code: MelodyErrorCode) {
    super(code);
    this.name = 'MelodyError';
  }
}

/** Every note of every track except the drums, in time order. */
export function melodyNotes(midi: Midi): MelodyNote[] {
  return midi.tracks
    .filter(track => !track.instrument.percussion && track.channel !== 9)
    .flatMap(track => track.notes.map(n => ({ midi: n.midi, time: n.time, duration: n.duration, velocity: n.velocity })))
    .sort((a, b) => a.time - b.time || a.midi - b.midi);
}

/** A copy scaled down so its loudest sample is `peak`; a quieter render is left as it is. */
export function normalizePeak(samples: Float32Array, peak: number): Float32Array {
  let max = 0;
  for (const s of samples) max = Math.max(max, Math.abs(s));
  const out = new Float32Array(samples);
  if (max > peak) {
    const gain = peak / max;
    for (let i = 0; i < out.length; i++) out[i] *= gain;
  }
  return out;
}

/** A mono 16-bit PCM WAV file. */
export function encodeWavMono16(samples: Float32Array, sampleRate: number): Blob {
  const dataSize = samples.length * 2;
  const view = new DataView(new ArrayBuffer(44 + dataSize));
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

/** When the last note ends (0 without notes). A loop, not Math.max(...list): a long transcription would overflow the stack. */
export function notesEnd(notes: readonly { time: number; duration: number }[]): number {
  let end = 0;
  for (const n of notes) end = Math.max(end, n.time + n.duration);
  return end;
}

export function isMidiFile(file: File): boolean {
  return /\.midi?$/i.test(file.name) || file.type === 'audio/midi' || file.type === 'audio/x-midi';
}

/** The notes played on a soft piano-like synth, mono, then brought under -1 dBFS. */
export async function renderMelody(notes: MelodyNote[], seconds: number): Promise<Float32Array> {
  // Loaded here, not at the top: the panel that imports this file does not need the audio engine until a melody is made.
  const Tone = await import('tone');
  const buffer = await Tone.Offline(() => {
    const synth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.005, decay: 0.3, sustain: 0.4, release: 0.8 },
    }).toDestination();
    synth.volume.value = -8;
    for (const n of notes) {
      synth.triggerAttackRelease(Tone.Frequency(n.midi, 'midi').toFrequency(), n.duration, n.time, n.velocity);
    }
  }, seconds, 1, MELODY_SAMPLE_RATE);
  return normalizePeak(buffer.getChannelData(0), 0.89);
}

/** "<name> (<suffix>).wav": the melody rendered, ready to be imported. */
export async function melodyFile(
  source: Midi | ArrayBuffer, name: string, suffix: string, render: typeof renderMelody = renderMelody,
): Promise<File> {
  let midi: Midi;
  if (source instanceof Midi) {
    midi = source;
  } else {
    try {
      midi = new Midi(source);
    } catch {
      throw new MelodyError('BAD_MIDI');
    }
  }
  const notes = melodyNotes(midi);
  if (notes.length === 0) throw new MelodyError('NO_NOTES');
  const end = notesEnd(notes);
  if (end > MELODY_MAX_SECONDS) throw new MelodyError('TOO_LONG');
  const samples = await render(notes, end + 1);
  return new File([encodeWavMono16(samples, MELODY_SAMPLE_RATE)], `${name} (${suffix}).wav`, { type: 'audio/wav' });
}
