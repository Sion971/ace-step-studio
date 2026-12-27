import { describe, expect, it } from 'vitest';
import { abcKey, abcMeter, fitGrid, guessKey, melodyLine, notesToAbc, quantise, writeScore, spell, splitDuration, type ScoreOptions } from './abcScore';
import { KEY_SIGNATURES, TIME_SIGNATURES } from './musicalOptions';
import type { RollNote } from './pianoRollModel';

let id = 0;
const note = (midi: number, time: number, duration: number, velocity = 0.7): RollNote => ({ id: `n${id++}`, track: 0, midi, time, duration, velocity });
/** Notes one after the other: [pitch or null for a silence, length in sixteenths], at 120 BPM (a sixteenth lasts 0.125 s). */
const tune = (...parts: [number | null, number][]) => {
  let at = 0;
  return parts.flatMap(([midi, len]) => { const n = midi === null ? [] : [note(midi, at * 0.125, len * 0.125)]; at += len; return n; });
};
const music = (abc: string) => abc.split('\n').slice(6).join('\n');
const write = (notes: RollNote[], o: Partial<ScoreOptions> = {}) => music(notesToAbc(notes, { bpm: 120, ...o }));

describe('the header', () => {
  it('holds the title, meter, tempo and key', () => {
    expect(notesToAbc(tune([60, 16]), { bpm: 120, title: 'My\nsong', timeSignature: '4', keyScale: 'G major' }).split('\n').slice(0, 6))
      .toEqual(['X:1', 'T:My song', 'M:4/4', 'L:1/16', 'Q:1/4=120', 'K:G']);
  });
  it('writes low parts in the bass clef, and a bass guitar an octave higher as on paper, under a clef that says so', () => {
    expect(notesToAbc(tune([50, 16]), { bpm: 120 })).toContain('K:C clef=bass\nD,16 |]');
    expect(notesToAbc(tune([40, 16]), { bpm: 120 })).toContain('K:C clef=bass-8\nE,16 |]');
    expect(notesToAbc(tune([64, 16]), { bpm: 120 })).toContain('K:C\n');
  });
  it('knows every key of the Create panel, with a signature that exists', () => {
    const written = /^(C|G|D|A|E|B|F#|F|Bb|Eb|Ab|Db|Gb|Am|Em|Bm|F#m|C#m|G#m|D#m|A#m|Dm|Gm|Cm|Fm|Bbm|Ebm)$/;
    for (const key of KEY_SIGNATURES.filter(Boolean)) expect(abcKey(key), key).toMatch(written);
    expect(['D# major', 'G# major', 'A# major', 'Db minor', 'Gb minor', 'C# major'].map(abcKey)).toEqual(['Eb', 'Ab', 'Bb', 'C#m', 'F#m', 'Db']);
    expect(['B♭ major', 'F♯ minor', 'Em', '', undefined, 'N/A', 'H major'].map(k => abcKey(k))).toEqual(['Bb', 'F#m', 'Em', 'C', 'C', 'C', 'C']);
  });
  it('reads the meter as the Studio stores it ("3"), and says when it cannot write it', () => {
    expect(TIME_SIGNATURES.map(m => [m, abcMeter(m).num, abcMeter(m).fallback])).toEqual([
      ['', 4, false], ['2', 2, false], ['3', 3, false], ['4', 4, false], ['6', 4, true], ['N/A', 4, false]]);
    expect(abcMeter('3/4')).toEqual({ num: 3, fallback: false });
    expect(abcMeter('6/8')).toEqual({ num: 4, fallback: true });
  });
});

describe('spelling', () => {
  const one = (pitch: number, key: string) => spell(pitch, key, new Map());
  it('follows the key signature, and signs what departs from it', () => {
    expect([[66, 'G'], [65, 'G'], [66, 'C'], [70, 'F'], [71, 'F'], [70, 'C'], [63, 'Em'], [61, 'E'], [60, 'E'], [65, 'F#']].map(([p, k]) => one(p as number, k as string)))
      .toEqual(['F', '=F', '^F', 'B', '=B', '_B', '^D', 'C', '=C', 'E']);
  });
  it('writes the octaves', () => {
    expect([36, 48, 60, 72, 84, 59].map(p => one(p, 'C'))).toEqual(['C,,', 'C,', 'C', 'c', "c'", 'B,']);
  });
  it('writes an accidental once a bar, again in the next one, and cancels it', () => {
    expect(write(tune([66, 4], [67, 4], [66, 4], [65, 4], [66, 16]))).toBe('^F4 G4 F4 =F4 | ^F16 |]');
  });
  it('signs the same note again in another octave: programs do not agree on what the first sign covers', () => {
    expect(write(tune([66, 4], [78, 4], [77, 4], [65, 4]))).toBe('^F4 ^f4 =f4 =F4 |]');
  });
});

describe('durations', () => {
  it('splits a length into values that can be written, cut at the beats', () => {
    const cases: [number, number, number[]][] = [
      [0, 5, [4, 1]], [0, 6, [6]], [0, 7, [4, 3]], [0, 16, [16]], [0, 12, [12]], [0, 13, [12, 1]], [0, 9, [8, 1]], [4, 8, [8]], [2, 4, [2, 2]],
      [1, 3, [3]], [3, 5, [1, 4]], [2, 8, [2, 6]], [8, 8, [8]], [0, 3, [3]], [0, 10, [8, 2]]];
    for (const [start, len, pieces] of cases) expect(splitDuration(start, len, 4), `${len} from ${start}`).toEqual(pieces);
  });
  it('beams by beat', () => {
    expect(write(tune([60, 2], [62, 2], [64, 2], [65, 2], [67, 2], [69, 2], [71, 2], [72, 2]))).toBe('C2D2 E2F2 G2A2 B2c2 |]');
  });
  it('ties a note over the bar line and fills the last bar', () => {
    expect(write(tune([null, 12], [60, 8]))).toBe('z12 C4- | C4 z12 |]');
  });
  it('writes a silence for a gap, a whole silent bar as one', () => {
    expect(write(tune([60, 2], [null, 2], [60, 4], [null, 24], [60, 16]))).toBe('C2z2 C4 z8 | Z | C16 |]');
  });
  it('goes to the next line every 4 bars', () => {
    expect(write(tune(...Array.from({ length: 6 }, () => [60, 16] as [number, number]))).split('\n')).toEqual(['C16 | C16 | C16 | C16 |', 'C16 | C16 |]']);
  });
  it('fills every bar exactly, whatever the notes', () => {
    let seed = 7;
    const draw = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (const timeSignature of ['2', '3', '4']) for (let round = 0; round < 60; round++) {
      const notes = Array.from({ length: 25 }, () => note(50 + draw(30), draw(4000) / 200, (1 + draw(300)) / 100));
      const abc = write(notes, { timeSignature });
      for (const bar of abc.replace(/\n/g, ' ').replace(/\|\]/, '').split('|')) {
        const lengths = [...bar.matchAll(/[A-Ga-gz][,']*(\d*)/g)].map(m => Number(m[1] || 1));
        if (!bar.includes('Z')) expect(lengths.reduce((a, b) => a + b, 0), abc).toBe(Number(timeSignature) * 4);
        for (const n of lengths) expect([1, 2, 3, 4, 6, 8, 12, 16]).toContain(n);
      }
    }
  });
});

describe('quantising', () => {
  it('puts the notes on the grid, closes the small holes between two notes, drops what is shorter than half a step', () => {
    expect(quantise([note(60, 0.02, 0.2), note(62, 0.26, 0.11), note(64, 0.51, 0.04), note(65, 1.01, 0.5)], { bpm: 120 }))
      .toMatchObject([{ pitch: 60, start: 0, len: 2 }, { pitch: 62, start: 2, len: 1 }, { pitch: 65, start: 8, len: 4 }]);
  });
  it('writes eighths alone when asked', () => {
    expect(quantise([note(60, 0.13, 0.2), note(62, 0.4, 0.3)], { bpm: 120, grid: 8 })).toMatchObject([{ pitch: 60, start: 2, len: 2 }, { pitch: 62, start: 4, len: 2 }]);
  });
  it('counts from the beat given, and moves the bars by the shift asked', () => {
    const notes = [note(60, 0.3, 0.5), note(62, 0.8, 0.5)];
    expect(quantise(notes, { bpm: 120, offset: 0.3 }).map(n => n.start)).toEqual([0, 4]);
    expect(quantise(notes, { bpm: 120, offset: 0.3, shiftBeats: 1 }).map(n => n.start)).toEqual([4, 8]);
  });
  it('moves the bars by half a beat too: a syncopated part hides where the beat is', () => {
    expect(quantise([note(60, 0.25, 0.5)], { bpm: 120, shiftBeats: -0.5 }).map(n => n.start)).toEqual([0]);
  });
  it('never loses a note played before the first beat', () => {
    expect(write([note(60, 0.05, 0.25), note(62, 0.3, 0.5)], { offset: 0.3 })).toBe('z12 z2C2 | D4 z12 |]');
  });
});

describe('the tempo and the beat, found in the notes', () => {
  const played = (bpm: number, offset: number, count = 260) => {
    let seed = 3;
    const draw = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    let at = 0;
    return Array.from({ length: count }, () => {
      at += [1, 2, 2, 2, 4, 4][Math.floor(draw() * 6)];
      return note(60, offset + (at * 15) / bpm + (draw() - 0.5) * 0.06, 0.15 + draw() * 0.2);
    });
  };
  it('refines the whole number the song carries, to a twentieth', () => {
    const grid = fitGrid(played(84.66, 0.35), 85);
    expect(Math.abs(grid.bpm - 84.66)).toBeLessThan(0.05);
    const step = 15 / grid.bpm;
    const away = (((grid.offset - 0.35) % step) + step) % step;
    expect(Math.min(away, step - away)).toBeLessThan(0.02);
    expect(grid.sure).toBe(true);
  });
  it('keeps the tempo given when the notes follow none', () => {
    let seed = 11;
    const notes = Array.from({ length: 200 }, () => { seed = (seed * 48271) % 2147483647; return note(60, (seed % 180000) / 1000, 0.2); });
    expect(fitGrid(notes, 90)).toMatchObject({ bpm: 90, sure: false });
    expect(fitGrid([], 90)).toEqual({ bpm: 90, offset: 0, sure: false });
  });
});

describe('the key, guessed from the notes', () => {
  const scale = (tonic: number, steps: number[]) => tune(...steps.map(s => [tonic + s, 4] as [number, number]));
  it('finds a major and a minor key', () => {
    expect(guessKey(scale(64, [0, 4, 7, 5, 4, 2, 0, 11, 9, 7, 4, 2, 0]))).toBe('E major');
    expect(guessKey(scale(57, [0, 3, 7, 5, 3, 2, 0, 11, 0, 7, 8, 7, 0]))).toBe('A minor');
    expect(guessKey(scale(58, [0, 4, 7, 5, 4, 2, 0, 11, 9, 7, 4, 2, 0]))).toBe('Bb major');
  });
  it('has none for no notes', () => { expect(guessKey([])).toBeNull(); });
});

describe('one voice', () => {
  const pitches = (notes: RollNote[]) => melodyLine(notes).map(n => n.midi);
  it('leaves out the octave ghosts of the transcription, above as below', () => {
    expect(pitches([note(64, 0, 0.5, 0.8), note(76, 0.02, 0.4, 0.5), note(66, 0.5, 0.5, 0.8), note(54, 0.5, 0.45, 0.4), note(68, 1, 0.5, 0.8)])).toEqual([64, 66, 68]);
  });
  it('leaves out a lone note far from the line', () => {
    expect(pitches([note(64, 0, 0.4), note(66, 0.4, 0.4), note(95, 0.8, 0.15, 0.4), note(64, 1, 0.4), note(62, 1.4, 0.4)])).toEqual([64, 66, 64, 62]);
  });
  it('keeps every note placed by hand, however far or short', () => {
    const far = { ...note(95, 0.8, 0.15, 0.4), edited: true };
    expect(pitches([note(64, 0, 0.4), note(66, 0.4, 0.4), far, note(64, 1, 0.4), note(62, 1.4, 0.4)])).toEqual([64, 66, 95, 64, 62]);
    // Over a longer note the transcription heard, the one placed by hand is written.
    expect(pitches([note(64, 0, 2, 0.9), { ...note(80, 1, 0.1, 0.4), edited: true }])).toEqual([80]);
    expect(quantise([note(60, 0, 0.1), { ...note(62, 0.02, 0.05), edited: true }], { bpm: 120 })).toMatchObject([{ pitch: 62, start: 0 }]);
  });
  it('keeps a real leap that the voice stays on', () => {
    expect(pitches([note(59, 0, 0.4), note(71, 0.4, 0.8), note(69, 1.2, 0.5), note(71, 1.7, 0.5)])).toEqual([59, 71, 69, 71]);
  });
  it('trims a note that runs a little into the next one', () => {
    const line = melodyLine([note(60, 0, 0.55), note(62, 0.5, 0.5)]);
    expect(line.map(n => [n.midi, n.time, Number(n.duration.toFixed(2))])).toEqual([[60, 0, 0.5], [62, 0.5, 0.5]]);
  });
});

describe('the lyrics', () => {
  const at = (...words: [string, number][]) => words.map(([text, sixteenth]) => ({ text, time: sixteenth * 0.125 }));

  it('go under their notes, line by line, a held syllable marked', () => {
    const abc = write(tune([60, 4], [62, 4], [64, 4], [65, 4], [null, 16], [67, 8], [69, 8]), { words: at(['Matin', 0], ['clair', 8], ['mon', 32], ['roi', 40]) });
    expect(abc).toBe('C4 D4 E4 F4 | Z | G8 A8 |]\nw:Ma- tin clair_ mon roi');
  });
  it('follow a note cut by a beat or a bar line', () => {
    expect(write(tune([60, 14], [62, 6], [64, 12]), { words: at(['Oh', 0], ['que', 14], ['oui', 20]) }))
      .toBe('C12- C2D2- | D4 E12 |]\nw:Oh_ que_ oui');
  });
  it('leave the notes without words empty, and the signs ABC reads as commands as they are written', () => {
    expect(write(tune([60, 4], [null, 60], [62, 4], [64, 4]), { words: at(['peut-être*', 64]) }))
      .toBe('C4 z12 | Z | Z |\nZ | D4 E4 z8 |]\nw:peut- être\\*');
  });
  it('keep the time of the notes when the bars are moved', () => {
    const notes = tune([60, 4], [62, 4], [64, 4], [65, 4]);
    expect(write(notes, { words: at(['un', 0], ['deux', 4], ['trois', 8], ['quat', 12]), shiftBeats: 1, offset: 0 })).toContain('w:un deux trois quat');
    expect(write(notes, { words: [] })).not.toContain('w:');
  });
});

it('says which note each written note is, a tied one several times', () => {
  const notes = tune([60, 14], [null, 2], [62, 4]);
  const { abc, ids } = writeScore(notes, { bpm: 120 });
  expect(abc).toBe(notesToAbc(notes, { bpm: 120 }));
  expect(music(abc)).toBe('C12- C2z2 | D4 z12 |]');
  expect(ids).toEqual([notes[0].id, notes[0].id, notes[1].id]);
});
