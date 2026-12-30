// components/musicXml.ts
//
// The score (abcScore.ts) as a MusicXML 4.0 file, which MuseScore, Finale, Sibelius and Dorico open to go on writing. The same bars,
// values, signs and words as on the page; what groups the notes under beams is left to the program that opens it.

import { type Score, type WrittenNote } from './abcScore';

/** Sixteenths → the name of the value, dotted or not: all those splitDuration gives. */
const VALUES: Record<number, [string, boolean]> = {
  1: ['16th', false], 2: ['eighth', false], 3: ['eighth', true], 4: ['quarter', false], 6: ['quarter', true], 8: ['half', false], 12: ['half', true], 16: ['whole', false],
};
const SIGNS: Record<number, string> = { [-1]: 'flat', 0: 'natural', 1: 'sharp' };

const escape = (text: string) => text
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function musicXml({ bars, key, meter, clef, bpm }: Score, { title, part }: { title: string; part: string }): string {
  const lowered = clef === 'bass-8' ? 1 : 0; // the page writes a bass guitar an octave up; the file says what sounds
  const written = bars.flat().filter((n) => n.pitch);
  let isInsideWord = false;

  const lyric = (n: WrittenNote): string => {
    if (!n.under || n.under === 'hold') return '';
    const { text, joins } = n.under;
    const syllabic = isInsideWord ? (joins ? 'middle' : 'end') : joins ? 'begin' : 'single';
    isInsideWord = joins;
    const isHeld = !joins && written[written.indexOf(n) + 1]?.under === 'hold';
    return `<lyric number="1"><syllabic>${syllabic}</syllabic><text>${escape(joins ? text.replace(/-$/, '') : text)}</text>${isHeld ? '<extend/>' : ''}</lyric>`;
  };

  const note = (n: WrittenNote): string => {
    const [type, isDotted] = VALUES[n.len];
    const value = `<voice>1</voice><type>${type}</type>${isDotted ? '<dot/>' : ''}`;
    if (!n.pitch) return `<note><rest/><duration>${n.len}</duration>${value}</note>`;
    const { letter, octave, sign, isShown } = n.pitch;
    const ties = [n.isTiedBack && 'stop', n.isTiedOn && 'start'].filter(Boolean);
    return `<note><pitch><step>${letter}</step>${sign ? `<alter>${sign}</alter>` : ''}<octave>${octave + 4 - lowered}</octave></pitch><duration>${n.len}</duration>`
      + ties.map((type) => `<tie type="${type}"/>`).join('') + value + (isShown ? `<accidental>${SIGNS[sign]}</accidental>` : '')
      + (ties.length ? `<notations>${ties.map((type) => `<tied type="${type}"/>`).join('')}</notations>` : '') + `${lyric(n)}</note>`;
  };

  const [sign, line] = clef === 'treble' ? ['G', 2] : ['F', 4];
  const start = '<attributes><divisions>4</divisions>'
    + `<key><fifths>${key.fifths}</fifths><mode>${key.isMinor ? 'minor' : 'major'}</mode></key><time><beats>${meter}</beats><beat-type>4</beat-type></time>`
    + `<clef><sign>${sign}</sign><line>${line}</line>${lowered ? '<clef-octave-change>-1</clef-octave-change>' : ''}</clef></attributes>`
    + `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(bpm)}</per-minute></metronome></direction-type><sound tempo="${bpm}"/></direction>`;
  const measures = bars.map((bar, i) => {
    const isSilent = bar.every((n) => !n.pitch);
    const notes = isSilent ? [`<note><rest measure="yes"/><duration>${meter * 4}</duration><voice>1</voice></note>`] : bar.map(note);
    return [`<measure number="${i + 1}">`, ...(i === 0 ? [start] : []), ...notes, ...(i === bars.length - 1 ? ['<barline location="right"><bar-style>light-heavy</bar-style></barline>'] : []), '</measure>'].join('\n');
  });
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">', `<work><work-title>${escape(title)}</work-title></work>`,
    '<identification><encoding><software>ACE-Step Studio</software></encoding></identification>',
    `<part-list><score-part id="P1"><part-name>${escape(part)}</part-name></score-part></part-list>`,
    '<part id="P1">', ...measures, '</part>', '</score-partwise>', ''].join('\n');
}
