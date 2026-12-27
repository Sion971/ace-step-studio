// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sungWords } from './sung-words.js';

const heard = (...words: [number, string][]) => words.map(([start, word]) => ({ start, end: start + 0.3, word }));

describe('the words of a score', () => {
  it('are those written, at the time they are heard, without the section tags', () => {
    const r = sungWords('[Verse 1]\nChaque matin,\nÀ mon réveil', heard([10, ' Chaque'], [10.6, ' matin'], [12, ' à'], [12.2, ' mon'], [12.6, ' réveil']));
    expect(r.words).toEqual([
      { text: 'Chaque', time: 10 }, { text: 'matin,', time: 10.6 }, { text: 'À', time: 12 }, { text: 'mon', time: 12.2 }, { text: 'réveil', time: 12.6 }]);
    expect(r).toMatchObject({ matched: 5, total: 5 });
  });
  it('a word misheard keeps its spelling, one not heard goes between its neighbours', () => {
    const { words } = sungWords("L'agneau de Dieu est là", heard([5, " L'anio"], [6, ' Dieu'], [7, ' là']));
    expect(words.map(w => w.text)).toEqual(["L'agneau", 'de', 'Dieu', 'est', 'là']);
    expect(words[1].time).toBeGreaterThan(5);
    expect(words[1].time).toBeLessThan(6);
    expect(words[4].time).toBe(7);
  });
  it('the last line not heard does not stretch to the end of the song', () => {
    const { words } = sungWords('Je chante\nencore une fois', heard([5, 'Je'], [5.4, 'chante']));
    expect(words.at(-1)!.time).toBeLessThan(12);
  });
  it('without written lyrics, the words heard are written', () => {
    expect(sungWords('', heard([1, ' Mon'], [1.5, ' cœur']))).toEqual({ words: [{ text: 'Mon', time: 1 }, { text: 'cœur', time: 1.5 }], matched: 2, total: 2 });
    expect(sungWords('[Instrumental]', heard([1, ' Mon'])).words).toHaveLength(1);
  });
});
