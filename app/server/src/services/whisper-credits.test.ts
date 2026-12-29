// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseWhisperJson, parseWhisperWords } from './whisper.js';

const segment = (start: number, text: string) => ({ start, end: start + 3, text, words: text.trim().split(' ').map((w, i) => ({ word: ` ${w}`, start: start + i * 0.3, end: start + i * 0.3 + 0.3 })) });
const json = (...texts: string[]) => JSON.stringify({ language: 'fr', segments: texts.map((t, i) => segment(i * 10, t)) });

describe('the subtitle credits Whisper writes when nobody sings', () => {
  it('are not lyrics', () => {
    const credits = ['Редактор субтитров Е.Воинова Корректор А.Кулакова', "Sous-titres réalisés para la communauté d'Amara.org", 'Sous-titrage Société Radio-Canada', "Sous-titrage ST' 501", 'Subtitles by the Amara.org community', "Merci d'avoir regardé cette vidéo !", 'Merci d’avoir regardé la vidéo.', 'Thanks for watching!'];
    const raw = json('Non rien ne me séparera', ...credits, 'de ton amour');
    expect(parseWhisperJson(raw)!.text.replace(/\s+/g, ' ')).toBe('Non rien ne me séparera de ton amour');
    expect(parseWhisperWords(raw)!.words.map((w) => w.word.trim()).join(' ')).toBe('Non rien ne me séparera de ton amour');
  });

  it('a song that only speaks of a title or an editor keeps its words', () => {
    const line = 'Sans sous-titres je comprends ton regard';
    expect(parseWhisperJson(json(line, 'et tes silences'))!.text).toContain('Sans sous-titres');
    expect(parseWhisperJson(json("Merci d'avoir regardé mon coeur", 'et tes silences'))!.text).toContain('regardé mon coeur');
  });
});

describe('what Whisper makes up in an intro or an ending without a voice', () => {
  const sure = (start: number, text: string, avg_logprob: number, probability: number) => {
    const s = segment(start, text);
    return { ...s, avg_logprob, words: s.words.map((w) => ({ ...w, probability })) };
  };
  const heard = (...segments: object[]) => parseWhisperJson(JSON.stringify({ language: 'fr', segments }))!.text.replace(/\s+/g, ' ');

  it('is left out: Whisper is sure neither of the phrase nor of its words', () => {
    // Measured on "Dis, te rappelles-tu" (2026-12-29): the first is made up, the second is sung.
    expect(heard(sure(2.6, 'chacune', -2.25, 0.35), sure(30, 'Te rappelles-tu', -0.23, 0.76), sure(200, 'encore', -1.8, 0.3))).toBe('Te rappelles-tu');
  });

  it('a phrase hard to hear in the middle of the song stays, and so does one only half doubted', () => {
    expect(heard(sure(10, 'Dis', -1.3, 0.8), sure(20, 'mots difficiles', -2, 0.3), sure(30, 'la fin', -0.9, 0.4))).toBe('Dis mots difficiles la fin');
  });

  it('nothing is left of an audio where nobody sings', () => {
    expect(heard(sure(5, 'oh', -1.9, 0.2), sure(60, 'yeah', -1.4, 0.3))).toBe('');
  });

  it('an instrumental has no words, even when Whisper doubts the phrase less than its words', () => {
    // Measured on "Via Dolorosa", an instrumental (2026-12-29): dots, and "You" twice.
    const dots = [[243.6, 0], [251, 0.06], [254.1, 0.88], [255.5, 0.94], [260, 0.96]].map(([start, probability]) => sure(start, '...', -0.6, probability));
    const segments = [sure(145.9, 'You', -0.97, 0.01), ...dots, sure(270.9, 'You', -0.96, 0.06)];
    expect(heard(...segments)).toBe('');
    expect(parseWhisperWords(JSON.stringify({ language: 'en', segments }))!.words).toEqual([]);
  });

  it('a hummed intro has no words: "oh", "la la" and what else it got from Whisper at its second attempts', () => {
    // Measured on "Dis, te rappelles-tu", hummed until 0:21 (2026-12-29).
    const intro: [number, string, number][] = [[0, 'Oh', 0.04], [1.9, 'Oh', 0.22], [7.6, 'La la la la la', 0.59], [10.5, 'Mais', 0], [13.5, 'Non', 0.41], [14.9, 'Oh', 0.56], [16.1, 'Oh', 0.86]];
    const hummed = intro.map(([start, text, probability]) => ({ ...sure(start, text, -0.87, probability), temperature: 0.6 }));
    const sung = { ...sure(29, 'Dis Te rappelles-tu', -0.76, 0.7), temperature: 1 };
    expect(heard(...hummed, sung)).toBe('Dis Te rappelles-tu');
  });

  it('a chant Whisper heard at once stays at the start of a song', () => {
    expect(heard({ ...sure(2, 'Oh oh oh', -0.3, 0.8), temperature: 0 }, sure(9, 'je chante', -0.3, 0.8))).toBe('Oh oh oh je chante');
  });

  it('an audio with nothing but "ah" has no lyrics', () => {
    expect(heard(sure(146, 'Ah...', -0.5, 0.8), sure(200, 'Ah...', -0.5, 0.8), sure(250, 'Ooh, la-la', -0.5, 0.8))).toBe('');
  });

  it('one or two words hardly believed before the first line are left out, even heard at the first attempt', () => {
    expect(heard({ ...sure(28.9, "Je l'aime", -0.36, 0.38), temperature: 0 }, sure(29.5, 'Dis te rappelles-tu', -0.36, 0.78))).toBe('Dis te rappelles-tu');
    expect(heard({ ...sure(9.8, 'Oh', -0.57, 0.66), temperature: 0.2 }, sure(28.6, 'Dis te rappelles-tu', -0.57, 0.81))).toBe('Dis te rappelles-tu');
  });
});
