// components/scoreLyrics.ts
//
// The words of a song under the notes of its score. The server gives each word the moment it is heard (Whisper, about a tenth of
// a second off); the notes come from the transcription of the voice, which adds some and misses others. Each word is put on the
// note that starts nearest, all of them in order, then its syllables on the notes up to the next word. Pure functions.

import type { RollNote } from './pianoRollModel';

export interface SungWord { text: string; /** Seconds. */ time: number }
export interface NoteSpan { start: number; end: number }
/** What is written under a note: a syllable (`joins`: the word goes on), the syllable before it held, or nothing. */
export type UnderNote = { text: string; joins: boolean } | 'hold' | null;

// ----------------------------------------------------------------------------------------- syllables --
const VOWEL = /[aeiouyàâäáãåæèéêëìíîïòóôöõøœùúûüýÿаеёиоуыэюя]/i;
const CYRILLIC_VOWEL = /[аеёиоуыэюя]/i;
const SIGN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/; // kana, Chinese characters, Korean syllables
const SMALL_KANA = /[ぁぃぅぇぉゃゅょっァィゥェォャュョッー]/;
/** Two consonants said together at the start of a syllable. */
const PAIR = /^(ch|ph|th|sh|gn|[bcdfgptv][rl])$/i;

/**
 * Where two vowels are said apart in French, by the spelling: "pa·ys", "cri·er" (an "i" after a consonant and "l" or "r"), "ru·elle".
 * Kept to French endings: "bueno", "patria" and the silent ends ("crie", "prient", "rue") are one sound.
 */
const APART = [
  /(?<=(?<!\p{L})pa)(?=ys)/giu,
  /(?<=[bcdfgptv][lr]i)(?=er|ez|é|è|eu|on|om|an)/giu,
  /(?<=cli)(?=ents?(?!\p{L}))/giu,
  /(?<=(?<![aeéogq])u)(?=(?:er|els?|elles?|ets?|ettes?|eurs?|euses?|ages?)(?!\p{L}))/giu,
];

/** A word as sounds: vowel groups and consonants ("qu" and "gu" are consonants, a sign goes with what is before it). */
function sounds(word: string, language?: 'en'): { text: string; vowel: boolean }[] {
  const cuts = new Set(language === 'en' ? [] : APART.flatMap(rule => [...word.matchAll(rule)].map(m => m.index)));
  const out: { text: string; vowel: boolean }[] = [];
  for (let i = 0; i < word.length; i++) {
    const c = word[i]; const next = word[i + 1] ?? ''; const last = out[out.length - 1];
    if (/[qg]/i.test(c) && /u/i.test(next) && (/q/i.test(c) || /[eéèêiy]/i.test(word[i + 2] ?? ''))) { out.push({ text: c + next, vowel: false }); i++; continue; }
    if (!/\p{L}/u.test(c)) { if (last) last.text += c; else out.push({ text: c, vowel: false }); continue; }
    // "y" between two vowels, or before one at the start of a word, is a consonant (voyage, yeux).
    const vowel = VOWEL.test(c) && !(/y/i.test(c) && VOWEL.test(next) && (!last || last.vowel));
    const before = last?.vowel ? last.text.slice(-1) : '';
    const apart = cuts.has(i) || CYRILLIC_VOWEL.test(c) || /[ëïü]/i.test(c) || (/[aoé]/i.test(before) && /[éèâ]/i.test(c))
      || (/é/i.test(before) && (/[aou]/i.test(c) || (/e/i.test(c) && /\p{L}/u.test(next) && !/s/i.test(next))));
    if (vowel && last?.vowel && /\p{L}/u.test(before) && !apart) last.text += c;
    else out.push({ text: c, vowel });
  }
  return out;
}

/** A word cut where it is sung: "réveil" gives "ré", "veil". An approximation, by the letters and not by a dictionary. */
export function syllables(word: string, language?: 'en'): string[] {
  if (SIGN.test(word)) {
    const signs: string[] = [];
    for (const c of word) {
      if (signs.length && (!SIGN.test(c) || SMALL_KANA.test(c))) signs[signs.length - 1] += c;
      else signs.push(c);
    }
    return signs;
  }
  // "peut-être": the hyphen of the word is also where it is cut.
  const parts = word.split(/(?<=\p{L}-)(?=\p{L})/u);
  if (parts.length > 1) return parts.flatMap(p => syllables(p, language));

  const all = sounds(word, language);
  const out: string[] = [];
  let text = ''; let sung = false;
  for (let i = 0; i < all.length;) {
    if (all[i].vowel) {
      if (sung) { out.push(text); text = ''; }
      text += all[i++].text; sung = true;
      continue;
    }
    let end = i;
    while (end < all.length && !all[end].vowel) end++;
    const group = all.slice(i, end).map(s => s.text);
    if (!sung || end === all.length) text += group.join('');
    else {
      const starts = group.length - (group.length > 1 && PAIR.test(group.slice(-2).join('')) ? 2 : 1);
      out.push(text + group.slice(0, starts).join(''));
      text = group.slice(starts).join(''); sung = false;
    }
    i = end;
  }
  if (text) out.push(text);
  if (language === 'en' && out.length > 1) {
    const end = out[out.length - 1].replace(/[^\p{L}]/gu, '');
    const silent = /^[^aeiouy]+e$/i.test(end) && !/l+e$/i.test(end) || /^[^aeioutdy]+ed$/i.test(end) || /^[^aeiouyszxcg]+es$/i.test(end);
    if (silent) out.push(out.splice(-2).join(''));
  }
  return out;
}

/** The silent end of a French word ("mesu-re", "merveil-les"): the syllable before it is the one held. */
const isMute = (syllable: string) => /^[^aeiouyàâéèêëîïôûùœ]+es?[^\p{L}]*$/iu.test(syllable);

const ENGLISH = /^(the|and|you|your|my|of|to|with|is|it|this|that|we|i'm|don't|for|are)$/i;
const isEnglish = (words: SungWord[]) => words.filter(w => ENGLISH.test(w.text.replace(/[^\p{L}'’]/gu, '').replace('’', "'"))).length > words.length * 0.12;

// ----------------------------------------------------------------------------------------- placement --
/** A word is never put on a note further than this from the moment it was heard. */
const REACH_S = 1.2;
/** A silence this long ends a held syllable. */
const BREATH_S = 0.05;
/** Nor is a word held for longer than this: past it, the voice hums or the notes are another part's. */
const HELD_S = 5;

/** The note each word starts on (-1: none near enough), in order, at the least cost. */
function startNotes(times: number[], sizes: number[], notes: NoteSpan[]): number[] {
  // breaths[i]: how many silences there are before note i.
  const breaths = notes.map(() => 0);
  for (let i = 1; i < notes.length; i++) breaths[i] = breaths[i - 1] + (notes[i].start - notes[i - 1].end > BREATH_S ? 1 : 0);

  interface Step { note: number; cost: number; from: Step | null; word: number }
  let last: Step[] = [{ note: -1, cost: 0, from: null, word: -1 }];
  times.forEach((time, word) => {
    const here: Step[] = [];
    for (let i = 0; i < notes.length; i++) {
      const off = Math.abs(notes[i].start - time);
      if (off > REACH_S) continue;
      let best: Step | null = null;
      for (const step of last) {
        if (step.note > i) continue;
        let cost = step.cost + off / 0.15;
        if (step.note === i) cost += 3;
        else if (step.note >= 0 && step.word === word - 1) {
          const free = i - step.note;
          cost += 0.7 * Math.max(0, sizes[word - 1] - free) + 0.15 * Math.max(0, free - sizes[word - 1]);
          // A phrase starts after a breath: the notes between the breath and this word would stay without words.
          let k = i;
          while (k > step.note && breaths[k] === breaths[i]) k--;
          if (k > step.note) cost += 0.5 * (i - k - 1);
        }
        if (!best || cost < best.cost) best = { note: i, cost, from: step, word };
      }
      if (best) here.push(best);
    }
    // A word may also find no note: the ways without it stay open, at the price of a word a second off.
    last = [...here, ...last.map(step => ({ ...step, cost: step.cost + 8 }))];
    // For each note, only the cheapest way to it matters.
    const cheapest = new Map<number, Step>();
    for (const step of last) { const known = cheapest.get(step.note); if (!known || step.cost < known.cost) cheapest.set(step.note, step); }
    last = [...cheapest.values()];
  });
  const found = times.map(() => -1);
  for (let step: Step | null = last.reduce((a, b) => (b.cost < a.cost ? b : a)); step && step.word >= 0; step = step.from) found[step.word] = step.note;
  return found;
}

/** What to write under each note. `placed`: the words that found one. */
export function placeWords(words: SungWord[], notes: NoteSpan[]): { under: UnderNote[]; placed: number } {
  const under: UnderNote[] = notes.map(() => null);
  if (words.length === 0 || notes.length === 0) return { under, placed: 0 };
  const language = isEnglish(words) ? 'en' as const : undefined;
  const cut = words.map(w => syllables(w.text, language));
  const sizes = cut.map(s => s.length);

  // Whisper is early or late by about the same amount all along: measured once, then taken away.
  let starts = startNotes(words.map(w => w.time), sizes, notes);
  const gaps = starts.flatMap((n, i) => (n < 0 ? [] : [notes[n].start - words[i].time])).sort((a, b) => a - b);
  const late = gaps.length >= 8 ? gaps[gaps.length >> 1] : 0;
  if (late) starts = startNotes(words.map(w => w.time + late), sizes, notes);

  const placed = starts.flatMap((note, word) => (note < 0 ? [] : [{ note, word }]));
  placed.forEach(({ note, word }, i) => {
    const parts = cut[word];
    if (placed[i + 1]?.note === note || placed[i - 1]?.note === note) {
      // Several words on one note.
      const there = under[note];
      under[note] = { text: (there && there !== 'hold' ? `${there.text} ` : '') + words[word].text, joins: false };
      if (placed[i + 1]?.note === note) return;
    }
    const next = placed[i + 1]?.note ?? notes.length;
    // Its notes: up to a breath, or further when its syllables need them.
    let end = note + 1;
    while (end < next && notes[end].start - notes[end - 1].end <= BREATH_S && notes[end].start - notes[note].start < HELD_S) end++;
    end = Math.min(next, Math.max(end, Math.min(note + parts.length, next)));
    // ...but not across a long silence.
    for (let k = note + 1; k < end; k++) if (notes[k].start - notes[k - 1].end > 1) end = k;
    if (placed[i - 1]?.note === note) { for (let k = note + 1; k < end; k++) under[k] = 'hold'; return; }

    const room = end - note;
    const spare = room - parts.length;
    if (spare < 0) {
      parts.slice(0, room).forEach((text, k) => { under[note + k] = { text, joins: true }; });
      under[end - 1] = { text: parts.slice(room - 1).join(''), joins: false };
      return;
    }
    const heldBefore = spare > 0 && parts.length > 1 && isMute(parts[parts.length - 1]);
    let at = note;
    parts.forEach((text, k) => {
      under[at++] = { text, joins: k < parts.length - 1 };
      if (k === parts.length - (heldBefore ? 2 : 1)) for (let h = 0; h < spare; h++) under[at++] = 'hold';
    });
  });
  return { under, placed: placed.length };
}

const PAUSE_S = 0.4; // a silence this long ends a sung phrase

/**
 * The notes that sound where no word is sung (introduction, pause, end): what the separation leaves of the instruments, most of
 * the time. `line` is the melody among `notes`. It goes by phrases, cut by silences: one that carries no word is not sung. The
 * notes beside the melody (a second voice) go when they sound outside every sung phrase. One placed by hand always stays.
 */
export function unsungNotes(notes: RollNote[], line: RollNote[], words: SungWord[]): RollNote[] {
  if (words.length === 0) return [];
  const { under } = placeWords(words, line.map(n => ({ start: n.time, end: n.time + n.duration })));
  const phrases: { start: number; end: number; isSung: boolean }[] = [];
  line.forEach((n, i) => {
    const last = phrases[phrases.length - 1];
    const end = n.time + n.duration;
    if (last && n.time - last.end < PAUSE_S) {
      last.end = Math.max(last.end, end);
      last.isSung ||= under[i] !== null;
    } else phrases.push({ start: n.time, end, isSung: under[i] !== null });
  });
  const sung = phrases.filter(p => p.isSung);
  return notes.filter(n => !n.edited && !sung.some(p => n.time < p.end + PAUSE_S && n.time + n.duration > p.start - PAUSE_S));
}

/** One syllable as ABC writes it on a `w:` line. */
export function abcSyllable(u: UnderNote): string {
  if (u === null) return '~'; // a blank word: abcjs lets a rest use up the "*" that ABC has for this
  if (u === 'hold') return '_';
  return (u.joins ? u.text.replace(/-$/, '') : u.text).replace(/[-_*|~\\]/g, '\\$&').replace(/\s+/g, '~') + (u.joins ? '-' : '');
}
