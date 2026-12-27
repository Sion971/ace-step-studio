import { describe, expect, it } from 'vitest';
import { placeWords, syllables, type NoteSpan, type UnderNote } from './scoreLyrics';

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
