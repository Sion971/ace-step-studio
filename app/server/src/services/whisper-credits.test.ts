// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseWhisperJson, parseWhisperWords } from './whisper.js';

const segment = (start: number, text: string) => ({ start, end: start + 3, text, words: text.trim().split(' ').map((w, i) => ({ word: ` ${w}`, start: start + i * 0.3, end: start + i * 0.3 + 0.3 })) });
const json = (...texts: string[]) => JSON.stringify({ language: 'fr', segments: texts.map((t, i) => segment(i * 10, t)) });

describe('the subtitle credits Whisper writes when nobody sings', () => {
  it('are not lyrics', () => {
    const credits = ['Редактор субтитров Е.Воинова Корректор А.Кулакова', "Sous-titres réalisés para la communauté d'Amara.org", 'Sous-titrage Société Radio-Canada', "Sous-titrage ST' 501", 'Subtitles by the Amara.org community'];
    const raw = json('Non rien ne me séparera', ...credits, 'de ton amour');
    expect(parseWhisperJson(raw)!.text.replace(/\s+/g, ' ')).toBe('Non rien ne me séparera de ton amour');
    expect(parseWhisperWords(raw)!.words.map((w) => w.word.trim()).join(' ')).toBe('Non rien ne me séparera de ton amour');
  });

  it('a song that only speaks of a title or an editor keeps its words', () => {
    const line = 'Sans sous-titres je comprends ton regard';
    expect(parseWhisperJson(json(line, 'et tes silences'))!.text).toContain('Sans sous-titres');
  });
});
