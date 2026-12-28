import { describe, expect, it } from 'vitest';
import type { RollNote } from './pianoRollModel';
import { placeWords, syllables, type NoteSpan, type UnderNote, unsungNotes } from './scoreLyrics';

/** What a singer reads: "Cha- que", "_" for a syllable held, "." for a note without words. */
const read = (under: UnderNote[]) => under.map(u => (u === null ? '.' : u === 'hold' ? '_' : u.text + (u.joins ? '-' : ''))).join(' ');
/** Notes from their starts; each lasts until the next one, or `len` when given. */
const notes = (starts: number[], len?: number): NoteSpan[] =>
  starts.map((start, i) => ({ start, end: len ? start + len : starts[i + 1] ?? start + 0.5 }));
const place = (words: [string, number][], spans: NoteSpan[]) => read(placeWords(words.map(([text, time]) => ({ text, time })), spans).under);

describe('syllables', () => {
  it('cuts French words where they are sung', () => {
    const cut = (text: string) => text.split(' ').map(w => syllables(w).join('-')).join(' ');
    expect(cut('Chaque matin, à mon réveil')).toBe('Cha-que ma-tin, à mon ré-veil');
    expect(cut("Mon cœur s'élève, il ne peut se taire")).toBe("Mon cœur s'é-lè-ve, il ne peut se tai-re");
    expect(cut('merveilles demeure chanterai porté tendresse')).toBe('mer-veil-les de-meu-re chan-te-rai por-té ten-dres-se');
    expect(cut('Quand qui guitare voyage créer Noël')).toBe('Quand qui gui-ta-re vo-ya-ge cré-er No-ël');
    expect(cut('grâce gloire peuple agneau théâtre')).toBe('grâ-ce gloi-re peu-ple a-gneau thé-â-tre');
  });
  it('leaves the silent ends of English words where they are', () => {
    expect(['make', 'loved', 'waited', 'holding', 'fears'].map(w => syllables(w, 'en').join('-'))).toEqual(['make', 'loved', 'wai-ted', 'hol-ding', 'fears']);
    // The language is read in the words themselves.
    const line = 'and you make the rain fall'.split(' ').map((w, i): [string, number] => [w, i]);
    expect(place(line, notes([0, 1, 2, 2.5, 3, 4, 5]))).toBe('and you make _ the rain fall');
  });
  it('keeps a word without a vowel, a sign or a number whole', () => {
    expect(['"Je', 'mmh', '…', '24', "l'"].map(w => syllables(w))).toEqual([['"Je'], ['mmh'], ['…'], ['24'], ["l'"]]);
  });
  it('cuts two vowels said apart in French, and only those', () => {
    const cut = (text: string) => text.split(' ').map(w => syllables(w).join('-')).join(' ');
    expect(cut('pays paysage crier prière prions client ruelle cruel tuer nuage')).toBe('pa-ys pa-y-sa-ge cri-er pri-è-re pri-ons cli-ent ru-el-le cru-el tu-er nu-a-ge');
    // A silent end, and vowels said together.
    expect(cut('crie prient rue tuent jouer lueur nuit pluie bière premier longue payer')).toBe('crie prient rue tuent jouer lu-eur nuit pluie biè-re pre-mier lon-gue pa-yer');
    expect(cut('bueno fuego patria cuando')).toBe('bue-no fue-go pa-tria cuan-do');
    expect(['pays', 'friend', 'fries', 'cruel'].map(w => syllables(w, 'en').join('-')).slice(0, 3)).toEqual(['pays', 'friend', 'fries']);
  });
  it('cuts Cyrillic at its vowels, Japanese, Chinese and Korean at each sign', () => {
    expect(syllables('молоко')).toEqual(['мо', 'ло', 'ко']);
    expect(syllables('ありがとう')).toEqual(['あ', 'り', 'が', 'と', 'う']);
    expect(syllables('사랑,')).toEqual(['사', '랑,']);
  });
});

describe('words under the notes', () => {
  it('gives each syllable its note', () => {
    expect(place([['matin', 1], ['mon', 2]], notes([1, 1.5, 2]))).toBe('ma- tin mon');
  });
  it('holds the last syllable over the notes left before the next word', () => {
    expect(place([['mon', 1], ['cœur', 2.5]], notes([1, 1.5, 2, 2.5]))).toBe('mon _ _ cœur');
  });
  it('holds the sung vowel, not the silent end of the word', () => {
    expect(place([['mesure', 1], ['Ton', 3]], notes([1, 1.5, 2, 2.5, 3]))).toBe('me- su- _ re Ton');
  });
  it('puts the syllables that have no note of their own on the last one', () => {
    expect(place([['merveilles', 1], ['de', 2]], notes([1, 1.5, 2]))).toBe('mer- veilles de');
    expect(place([['je', 1], ["t'aime", 1.05], ['tant', 1.6]], notes([1, 1.6]))).toBe("je t'aime tant");
  });
  it('follows words heard a little early or late, all by the same amount', () => {
    const starts = [1, 1.4, 1.8, 2.2, 2.6, 3, 3.4, 3.8];
    const words = 'un deux trois quatre cinq six sept huit'.split(' ').map((w, i): [string, number] => [w, starts[i] - 0.22]);
    expect(place(words, notes(starts))).toBe('un deux trois quatre cinq six sept huit');
  });
  it('leaves notes far from any word without words, and starts again after a silence', () => {
    // A hum in the intro, then two phrases.
    expect(place([['Tu', 10], ['es', 10.5], ['là', 15]], notes([2, 2.5, 10, 10.5, 15], 0.45))).toBe('. . Tu es là');
    expect(place([['toi', 1], ['Mon', 6]], [{ start: 1, end: 1.5 }, { start: 4, end: 4.5 }, { start: 6, end: 6.5 }])).toBe('toi . Mon');
  });
  it('does not hold a word for longer than a breath lasts', () => {
    const starts = Array.from({ length: 20 }, (_, i) => 1 + i * 0.5);
    expect(place([['fin', 1]], notes(starts))).toBe(`fin${' _'.repeat(9)}${' .'.repeat(10)}`);
  });
  it('counts the words that found no note', () => {
    const { under, placed } = placeWords([{ text: 'loin', time: 1 }, { text: 'ici', time: 20 }], notes([20, 20.5]));
    expect(read(under)).toBe('i- ci');
    expect(placed).toBe(1);
    expect(placeWords([], notes([1])).under).toEqual([null]);
    expect(placeWords([{ text: 'a', time: 1 }], []).under).toEqual([]);
  });
});

describe('the notes that sound where no word is sung', () => {
  const n = (id: string, time: number, duration = 0.3, more: Partial<RollNote> = {}): RollNote => ({ id, track: 0, midi: 60, time, duration, velocity: 0.8, ...more });
  const sung = [{ text: 'Chaque', time: 11.3 }, { text: 'matin', time: 12 }, { text: 'Tu', time: 20 }];
  const phrase = [n('p1', 11.3, 0.7), n('p2', 12, 0.8), n('p3', 12.8, 3)];
  const found = (line: RollNote[], others: RollNote[] = []) => unsungNotes([...line, ...others], line, sung).map(x => x.id);

  it('are the groups between two silences that carry no word: introduction, short pause, end', () => {
    expect(found([n('intro', 1.6), n('late intro', 9.4), ...phrase, n('pause', 16.8), n('pause2', 17.1), n('tu', 20), n('end', 24)]))
      .toEqual(['intro', 'late intro', 'pause', 'pause2', 'end']);
  });
  it('are not a syllable held long, nor a phrase that Whisper hears a little off', () => {
    expect(found([...phrase, n('p4', 15.9, 3), n('tu', 20.9)])).toEqual([]);
  });
  it('are, beside the melody, those that sound while it is silent: a second voice stays', () => {
    expect(found([...phrase, n('tu', 20)], [n('second voice', 13, 1), n('leftover', 17.5)])).toEqual(['leftover']);
  });
  it('are never a note placed by hand, and are unknown without words', () => {
    expect(found([n('mine', 1.6, 0.3, { edited: true }), ...phrase])).toEqual([]);
    expect(unsungNotes(phrase, phrase, [])).toEqual([]);
  });
});
