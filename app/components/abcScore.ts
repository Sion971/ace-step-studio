// components/abcScore.ts
//
// The piano roll's notes written as sheet music, in ABC text (ABC 2.1). Pure functions: the tempo and the beat are found in
// the notes, one voice is kept, the notes are put on the grid, split into values that can be written and spelled in the key.

import type { RollNote } from './pianoRollModel';
import { abcSyllable, placeWords, type SungWord, type UnderNote } from './scoreLyrics';

export interface Grid { bpm: number; /** Seconds of a beat. */ offset: number; /** The notes do follow this tempo. */ sure: boolean }
export interface GridOptions { bpm: number; offset?: number; grid?: 8 | 16; /** Beats added before the first one, to place the bars; halves are allowed. */ shiftBeats?: number }
export interface ScoreOptions extends GridOptions { keyScale?: string; timeSignature?: string; title?: string; /** The words sung, written under the notes. */ words?: SungWord[] }
/** A note on the grid, counted in sixteenths. */
export interface GridNote { pitch: number; start: number; len: number; /** The note of the piano roll it comes from. */ id: string }
/** A pitch as it is written: its letter, its octave (0 for the one of middle C), sharp or flat, and whether that sign is shown. */
export interface Spelled { letter: string; octave: number; sign: number; isShown: boolean }
/** A value on the staff, in sixteenths; without a pitch, a silence. A note tied over a beat is written several times. */
export interface WrittenNote { len: number; pitch: Spelled | null; isTiedBack: boolean; isTiedOn: boolean; under: UnderNote }
export interface Score {
  abc: string;
  /** The piano-roll note behind each written one, in order. */
  ids: string[];
  bars: WrittenNote[][];
  key: { fifths: number; isMinor: boolean };
  /** Quarter notes in a bar. */
  meter: number;
  clef: 'treble' | 'bass' | 'bass-8';
  bpm: number;
}

const BEAT = 4; // sixteenths in a beat: 2/4, 3/4 and 4/4 only
const LETTERS = 'CDEFGAB';
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
// Sharps (+) or flats (-) of each major key, then of each minor one.
const MAJOR: Record<string, number> = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6 };
const MINOR: Record<string, number> = { A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6 };
// Keys with more than seven signs do not exist on paper (abcjs draws them wrong without a word): the same notes, named otherwise.
const SAME_MAJOR: Record<string, string> = { 'C#': 'Db', 'D#': 'Eb', 'G#': 'Ab', 'A#': 'Bb' };
const SAME_MINOR: Record<string, string> = { Db: 'C#', Gb: 'F#', Ab: 'G#' };

/** 'G major' → 'G', 'E minor' → 'Em', 'D# major' → 'Eb'; C when unknown. */
export function abcKey(keyScale?: string): string {
  const found = /^\s*([A-G])([#b♯♭]?)\s*(major|minor|m)?\s*$/i.exec(keyScale ?? '');
  if (!found) return 'C';
  const tonic = found[1].toUpperCase() + found[2].replace('♯', '#').replace('♭', 'b');
  const minor = /^m(inor)?$/i.test(found[3] ?? '');
  const name = (minor ? SAME_MINOR : SAME_MAJOR)[tonic] ?? tonic;
  return name in (minor ? MINOR : MAJOR) ? name + (minor ? 'm' : '') : 'C';
}

// How much each degree of the scale is heard in a piece in that key (Krumhansl and Kessler, 1982).
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** The key the notes fit best ('E major'), for a song that does not say it. A guess: a key and its relative are close. */
export function guessKey(notes: RollNote[]): string | null {
  const heard = new Array<number>(12).fill(0);
  for (const n of notes) heard[((n.midi % 12) + 12) % 12] += n.duration;
  if (!heard.some(Boolean)) return null;
  const centred = (v: number[]) => { const mean = v.reduce((a, b) => a + b, 0) / 12; return v.map(x => x - mean); };
  const h = centred(heard);
  let best = { fit: -Infinity, name: '' };
  for (const [mode, profile] of [['major', centred(MAJOR_PROFILE)], ['minor', centred(MINOR_PROFILE)]] as const) {
    const size = Math.hypot(...profile);
    for (let tonic = 0; tonic < 12; tonic++) {
      const fit = h.reduce((sum, x, pc) => sum + x * profile[(pc - tonic + 12) % 12], 0) / size;
      if (fit > best.fit) best = { fit, name: `${KEY_NAMES[tonic]} ${mode}` };
    }
  }
  return best.name;
}

/** '3' (as the Studio stores it) or '3/4'. What cannot be written yet (6/8...) falls back on 4/4, and says so. */
export function abcMeter(timeSignature?: string): { num: 2 | 3 | 4; fallback: boolean } {
  const found = /^\s*(\d+)(?:\/(\d+))?\s*$/.exec(timeSignature ?? '');
  if (!found) return { num: 4, fallback: false };
  const num = Number(found[1]);
  return (num === 2 || num === 3 || num === 4) && (found[2] ?? '4') === '4' ? { num, fallback: false } : { num: 4, fallback: true };
}

/** The sharps or flats each letter carries in a key (abcKey's names). */
function signature(key: string): { signs: Record<string, number>; count: number } {
  const count = key.endsWith('m') ? MINOR[key.slice(0, -1)] : MAJOR[key];
  const signs: Record<string, number> = {};
  for (const letter of count > 0 ? 'FCGDAEB'.slice(0, count) : 'BEADGCF'.slice(0, -count)) signs[letter] = Math.sign(count);
  return { signs, count };
}

/** A pitch in a key, with the sign its bar needs; `bar` holds the signs already written since the bar line. */
function spellNote(pitch: number, key: string, bar: Map<string, number>): Spelled {
  const { signs, count } = signature(key);
  const pc = ((pitch % 12) + 12) % 12;
  const within = (letter: number, sign: number) => (NATURAL[letter] + sign + 12) % 12 === pc;
  let letter = NATURAL.findIndex((_, i) => within(i, signs[LETTERS[i]] ?? 0));
  let sign = letter >= 0 ? signs[LETTERS[letter]] ?? 0 : 0;
  if (letter < 0) letter = NATURAL.findIndex((_, i) => within(i, 0));
  if (letter < 0) {
    sign = count < 0 || (count === 0 && (pc === 10 || pc === 3)) ? -1 : 1;
    letter = NATURAL.findIndex((_, i) => within(i, sign));
  }
  const name = LETTERS[letter];
  const octave = Math.floor((pitch - sign) / 12) - 5; // 0 for the octave of middle C
  const usual = signs[name] ?? 0;
  const inBar = bar.get(name + octave) ?? usual;
  // Signed in another octave of this bar: ABC extends that sign to all of them, abcjs does not. Written out, both agree.
  const elsewhere = [...bar].some(([where, s]) => where[0] === name && where !== name + octave && s !== sign);
  const shown = inBar !== sign || elsewhere || (sign !== usual && !bar.has(name + octave));
  if (shown) bar.set(name + octave, sign);
  return { letter: name, octave, sign, isShown: shown };
}

const abcNote = ({ letter, octave, sign, isShown }: Spelled): string => (isShown ? { '-1': '_', 0: '=', 1: '^' }[String(sign) as '-1' | '0' | '1'] : '')
  + (octave > 0 ? letter.toLowerCase() + "'".repeat(octave - 1) : letter + ','.repeat(-octave));

/** The same in ABC. */
export const spell = (pitch: number, key: string, bar: Map<string, number>): string => abcNote(spellNote(pitch, key, bar));

/**
 * The exact tempo around the one the song carries, and where the beat falls, from the notes alone. The song's tempo is a whole
 * number; a song at 84.66 written on a grid at 85 is a full beat away at its end.
 */
export function fitGrid(notes: RollNote[], bpm: number): Grid {
  const unsure = { bpm, offset: 0, sure: false };
  if (notes.length < 24) return unsure;
  /** How well the attacks agree on a grid of `perBeat` lines in a beat (0 to 1), and the time of one of its lines. */
  const agree = (tempo: number, perBeat: number, weigh = false) => {
    const turn = (2 * Math.PI * tempo * perBeat) / 60;
    let x = 0; let y = 0; let sum = 0;
    for (const n of notes) { const w = weigh ? n.duration : 1; x += w * Math.cos(turn * n.time); y += w * Math.sin(turn * n.time); sum += w; }
    const line = Math.atan2(y, x) / turn;
    return { much: Math.hypot(x, y) / sum, line: line < 0 ? line + (2 * Math.PI) / turn : line };
  };
  let best = { bpm, much: 0 };
  for (let tempo = bpm * 0.97; tempo <= bpm * 1.03; tempo += 0.01) {
    const much = agree(tempo, 4).much + agree(tempo, 2).much;
    if (much > best.much) best = { bpm: tempo, much };
  }
  // By chance alone the best of these tempos reaches about 3/√n on each of the two grids.
  if (best.much < 6 / Math.sqrt(notes.length)) return unsure;
  // Of the four sixteenths, the beat is the one nearest to where the long notes start. A first guess only: a syncopated part
  // is off by half a beat, which its notes cannot tell; `shiftBeats` puts it right.
  const step = 15 / best.bpm;
  const line = agree(best.bpm, 4).line;
  const beat = agree(best.bpm, 1, true).line;
  return { bpm: Math.round(best.bpm * 100) / 100, offset: (line + Math.round((beat - line) / step) * step + 4 * step) % (4 * step), sure: true };
}

const BY_HAND = 1000; // seconds of sound: more than a song can weigh

/**
 * One voice out of a transcription. Among notes that sound together, the path that keeps the most sound with the fewest wide
 * leaps: the highest note is often the octave ghost of the one sung. A note placed by hand is always worth more than those.
 */
export function melodyLine(notes: RollNote[]): RollNote[] {
  const all = notes.filter(n => n.duration > 0).sort((a, b) => a.time - b.time || a.midi - b.midi);
  if (all.length === 0) return [];
  const byPitch = [...all].sort((a, b) => a.midi - b.midi);
  const half = all.reduce((sum, n) => sum + n.duration, 0) / 2;
  let sum = 0;
  const centre = byPitch.find(n => (sum += n.duration) >= half)!.midi; // the pitch the voice stays around
  const worth = all.map(n => n.duration * (0.3 + n.velocity) - 0.012 * Math.max(0, Math.abs(n.midi - centre) - 9) + (n.edited ? BY_HAND : 0));
  const score: number[] = []; const from: number[] = [];
  for (let i = 0; i < all.length; i++) {
    score[i] = worth[i]; from[i] = -1;
    // Far enough back, every path has gone through one of these notes.
    for (let j = i - 1; j >= Math.max(0, i - 40); j--) {
      const over = all[j].time + all[j].duration - all[i].time;
      if (over > Math.min(0.12, all[j].duration / 2)) continue;
      const rest = Math.max(0, all[i].time - all[j].time - all[j].duration);
      const leap = Math.max(0, Math.abs(all[i].midi - all[j].midi) - 5);
      const path = score[j] + worth[i] - 0.03 * leap / (1 + rest);
      if (path > score[i]) { score[i] = path; from[i] = j; }
    }
  }
  const line: RollNote[] = [];
  for (let i = score.indexOf(Math.max(...score)); i >= 0; i = from[i]) line.unshift(all[i]);
  return line.map((n, i) => ({ ...n, duration: Math.min(n.duration, (line[i + 1]?.time ?? Infinity) - n.time) }));
}

/** The notes of one voice on the grid, in sixteenths from the first bar. */
export function quantise(notes: RollNote[], { bpm, offset = 0, grid = 16, shiftBeats = 0 }: GridOptions): GridNote[] {
  const unit = 16 / grid;
  const step = (15 / bpm) * unit;
  const out: GridNote[] = [];
  const byHand = new Set(notes.filter(n => n.edited).map(n => n.id));
  for (const n of [...notes].sort((a, b) => a.time - b.time)) {
    if (n.duration < step / 2 && !n.edited) continue;
    const start = Math.round((n.time - offset) / step) * unit + Math.round(shiftBeats * BEAT);
    const end = Math.max(start + unit, Math.round((n.time + n.duration - offset) / step) * unit + Math.round(shiftBeats * BEAT));
    // Two notes on the same line of the grid: the first one stays, unless the other was placed by hand.
    if (n.edited && out.length && start <= out[out.length - 1].start && !byHand.has(out[out.length - 1].id)) out.pop();
    const last = out[out.length - 1];
    if (last && start <= last.start) continue;
    // A hole of one step between two notes is how a voice is cut, not a silence to write.
    if (last && start - (last.start + last.len) <= unit) last.len = start - last.start;
    out.push({ pitch: n.midi, start, len: end - start, id: n.id });
  }
  return out;
}

/** A length inside a bar as values that can be written, tied or not: up to the next beat first, then from beat to beat. */
export function splitDuration(start: number, len: number, beat: number): number[] {
  const pieces: number[] = [];
  let at = start; let left = len;
  while (left > 0) {
    const toBeat = beat - (at % beat);
    const piece = at % beat !== 0 ? Math.min(left, toBeat)
      : left >= 16 && at % 16 === 0 ? 16 : left >= 12 ? 12 : left >= 8 ? 8 : left === 6 ? 6 : Math.min(left, 4);
    pieces.push(piece); at += piece; left -= piece;
  }
  return pieces;
}

/** The notes as an ABC tune: one voice, 4 bars a line (3 with words). */
export const notesToAbc = (notes: RollNote[], o: ScoreOptions): string => writeScore(notes, o).abc;

/** The same, with what other programs need to write it (musicXml.ts). */
export function writeScore(notes: RollNote[], o: ScoreOptions): Score {
  const key = abcKey(o.keyScale);
  const { num } = abcMeter(o.timeSignature);
  const bar = num * BEAT;
  let voice = quantise(notes, o);
  const seconds = (sixteenth: number) => ((sixteenth - Math.round((o.shiftBeats ?? 0) * BEAT)) * 15) / o.bpm + (o.offset ?? 0);
  const { under } = placeWords(o.words ?? [], voice.map(n => ({ start: seconds(n.start), end: seconds(n.start + n.len) })));
  // Notes before the first beat get a bar of their own.
  const before = voice.length && voice[0].start < 0 ? Math.ceil(-voice[0].start / bar) * bar : 0;
  voice = voice.map(n => ({ ...n, start: n.start + before }));

  // The clef follows the middle of the part. A bass guitar is read an octave above what it plays.
  const sorted = voice.map(n => n.pitch).sort((a, b) => a - b);
  const middle = sorted[sorted.length >> 1] ?? 60;
  const clef = middle < 45 ? 'bass-8' : middle < 55 ? 'bass' : 'treble';
  if (middle < 45) voice = voice.map(n => ({ ...n, pitch: n.pitch + 12 }));

  const bars = Math.max(1, Math.ceil(voice.reduce((end, n) => Math.max(end, n.start + n.len), 0) / bar));
  const written: string[] = [];
  const staff: WrittenNote[][] = [];
  const ids: string[] = [];
  const sung: string[][] = []; // for each bar, what goes under each of its written notes
  let next = 0;
  for (let b = 0; b < bars; b++) {
    const from = b * bar; const to = from + bar;
    const signs = new Map<string, number>();
    let text = '';
    const below: string[] = [];
    const values: WrittenNote[] = [];
    const put = (at: number, len: number, pitch: Spelled | null, comesFrom: boolean, goesOn: boolean, under: UnderNote) => {
      const pieces = splitDuration(at - from, len, BEAT);
      let where = at - from;
      pieces.forEach((piece, i) => {
        if (where > 0 && where % BEAT === 0) text += ' ';
        const isTiedOn = pitch !== null && (i < pieces.length - 1 || goesOn);
        const shown = pitch && { ...pitch, isShown: pitch.isShown && i === 0 };
        text += (shown ? abcNote(shown) : 'z') + (piece > 1 ? piece : '') + (isTiedOn ? '-' : '');
        values.push({ len: piece, pitch: shown, isTiedBack: pitch !== null && (i > 0 || comesFrom), isTiedOn, under: i === 0 && !comesFrom ? under : under && 'hold' });
        where += piece;
      });
    };
    let at = from;
    while (at < to) {
      while (next < voice.length && voice[next].start + voice[next].len <= at) next++;
      const n = voice[next];
      if (!n || n.start >= to) { put(at, to - at, null, false, false, null); break; }
      if (n.start > at) { put(at, n.start - at, null, false, false, null); at = n.start; }
      const end = Math.min(to, n.start + n.len);
      // A note written in several, tied: its syllable goes under the first one.
      const first = n.start === at ? abcSyllable(under[next]) : under[next] ? '_' : '~';
      splitDuration(at - from, end - at, BEAT).forEach((_, i) => {
        ids.push(n.id);
        below.push(i === 0 ? first : under[next] ? '_' : '~');
      });
      put(at, end - at, spellNote(n.pitch, key, signs), n.start < at, n.start + n.len > to, under[next]);
      at = end;
    }
    sung.push(below);
    staff.push(values);
    written.push(/^z\d+$/.test(text) && Number(text.slice(1)) === bar ? 'Z' : text);
  }
  const lines: string[] = [];
  const barsPerLine = o.words?.length ? 3 : 4; // the words need room
  for (let i = 0; i < written.length; i += barsPerLine) {
    lines.push(written.slice(i, i + barsPerLine).join(' | ') + (i + barsPerLine < written.length ? ' |' : ' |]'));
    // "clair_": the line that shows a held syllable starts at the word. Blanks at the end of the line say nothing.
    const words = sung.slice(i, i + barsPerLine).flat().join(' ').replace(/([^\s_~-]) _/g, '$1_').replace(/( ?~)+$/, '');
    if (words) lines.push(`w:${words}`);
  }

  const abc = ['X:1', `T:${(o.title || '').replace(/\s+/g, ' ').trim()}`, `M:${num}/4`, 'L:1/16', `Q:1/4=${Math.round(o.bpm)}`, `K:${key}${clef === 'treble' ? '' : ` clef=${clef}`}`, ...lines].join('\n');
  return { abc, ids, bars: staff, key: { fifths: signature(key).count, isMinor: key.endsWith('m') }, meter: num, clef, bpm: o.bpm };
}
