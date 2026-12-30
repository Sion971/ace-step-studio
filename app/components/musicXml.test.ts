// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { writeScore, type ScoreOptions } from './abcScore';
import { musicXml } from './musicXml';
import type { RollNote } from './pianoRollModel';

/** Notes one after the other: [pitch or null for a silence, length in sixteenths], at 120 BPM (a sixteenth lasts 0.125 s). */
const tune = (...parts: [number | null, number][]): RollNote[] => {
  let at = 0;
  return parts.flatMap(([midi, len], i) => {
    const n = midi === null ? [] : [{ id: `n${i}`, track: 0, midi, time: at * 0.125, duration: len * 0.125, velocity: 0.7 }];
    at += len;
    return n;
  });
};
const xmlOf = (notes: RollNote[], o: Partial<ScoreOptions> = {}, part = 'Voix') => {
  const options = { bpm: 120, title: 'Song', ...o };
  return musicXml(writeScore(notes, options), { title: options.title, part });
};
const read = (xml: string) => new DOMParser().parseFromString(xml, 'text/xml');
const text = (el: Element | Document, path: string) => el.querySelector(path)?.textContent ?? null;
const all = (el: Element | Document, path: string) => [...el.querySelectorAll(path)];
const MIDI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** What sounds: [pitch or null, length], a tied note as one. */
const heard = (xml: string) => all(read(xml), 'note').reduce<[number | null, number][]>((out, n) => {
  const pitch = n.querySelector('pitch') && MIDI[text(n, 'step')!] + Number(text(n, 'alter') ?? 0) + 12 * (Number(text(n, 'octave')) + 1);
  const len = Number(text(n, 'duration'));
  const last = out[out.length - 1];
  if (last && (n.querySelector('tie[type="stop"]') || (pitch === null && last[0] === null))) last[1] += len;
  else out.push([pitch, len]);
  return out;
}, []);

describe('a score as MusicXML', () => {
  it('says the title, part, tempo, key, meter and clef', () => {
    const doc = read(xmlOf(tune([62, 12]), { title: 'Tom & <Léa>', keyScale: 'G minor', timeSignature: '3', bpm: 84.66 }, 'Voix "1"'));
    expect([text(doc, 'work-title'), text(doc, 'part-name'), text(doc, 'fifths'), text(doc, 'mode'), text(doc, 'beats'), text(doc, 'beat-type'), text(doc, 'per-minute')])
      .toEqual(['Tom & <Léa>', 'Voix "1"', '-2', 'minor', '3', '4', '85']);
    expect(doc.querySelector('sound')!.getAttribute('tempo')).toBe('84.66');
    expect([text(doc, 'sign'), text(doc, 'line'), text(doc, 'clef-octave-change')]).toEqual(['G', '2', null]);
  });

  it('keeps every note, silence and length, ties across bars included', () => {
    const parts: [number | null, number][] = [[60, 5], [63, 3], [null, 2], [66, 14], [null, 24], [58, 16]];
    expect(heard(xmlOf(tune(...parts), { keyScale: 'Bb major' }))).toEqual(parts);
  });

  it('gives a bass guitar the pitch it plays, under the clef that writes it an octave higher', () => {
    const xml = xmlOf(tune([40, 16]));
    expect(heard(xml)).toEqual([[40, 16]]);
    expect([text(read(xml), 'sign'), text(read(xml), 'clef-octave-change')]).toEqual(['F', '-1']);
  });

  it('names the values, with their dot, and a silent bar as a whole one', () => {
    const doc = read(xmlOf(tune([60, 1], [62, 3], [64, 6], [65, 2], [67, 4], [null, 16], [60, 12], [62, 4])));
    const notes = all(doc, 'note').map((n) => `${text(n, 'type') ?? 'bar'}${n.querySelector('dot') ? '.' : ''}`);
    expect(notes).toEqual(['16th', 'eighth.', 'quarter.', 'eighth', 'quarter', 'bar', 'half.', 'quarter']);
    expect(doc.querySelector('rest[measure="yes"]')).not.toBeNull();
  });

  it('writes the signs where the page shows them', () => {
    const doc = read(xmlOf(tune([66, 4], [67, 4], [66, 4], [65, 4], [66, 4], [70, 4], [null, 8])));
    expect(all(doc, 'note').map((n) => text(n, 'accidental'))).toEqual(['sharp', null, null, 'natural', 'sharp', 'flat', null]);
  });

  it('puts the words under their notes: syllables joined, held ones drawn out', () => {
    const words = [{ text: 'Je', time: 0 }, { text: 'chantais', time: 0.5 }, { text: 'là', time: 1.5 }].map((w) => ({ ...w, end: w.time + 0.4 }));
    const doc = read(xmlOf(tune([60, 4], [62, 4], [64, 4], [65, 4], [67, 4], [null, 12]), { words } as Partial<ScoreOptions>));
    const under = all(doc, 'note').filter((n) => n.querySelector('pitch')).map((n) => (n.querySelector('lyric') ? `${text(n, 'syllabic')} ${text(n, 'lyric text')}${n.querySelector('extend') ? '_' : ''}` : ''));
    expect(under).toEqual(['single Je', 'begin chan', 'end tais', 'single là_', '']);
  });

  it('leaves out what XML cannot hold', () => {
    expect(xmlOf(tune([60, 16]), { title: 'a\u0008b' })).toContain('<work-title>ab</work-title>');
  });
});
