// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fr } from '../i18n/fr';
import { en } from '../i18n/en';
import { ru } from '../i18n/ru';
import { ja } from '../i18n/ja';
import { VOCAL_LANGUAGE_KEYS } from '../components/VocalSettings';
import { bpmFromText, effectiveLanguage, languageToWrite, lmLanguage, realLanguage, sampleToDraft } from './localDraft';

describe('sampleToDraft', () => {
  it('builds the same draft shape the OpenRouter pre-flight gives', () => {
    expect(sampleToDraft({ caption: ' pop joyeux ', lyrics: '[Verse]\nla', bpm: 120, duration: 90, keyScale: 'C Major', timeSignature: '4' }))
      .toEqual({ title: '', caption: 'pop joyeux', lyrics: '[Verse]\nla', tags: [], bpm: 120, keyScale: 'C Major', timeSignature: '4', durationSec: 90, coverPrompt: '' });
  });
  it('turns missing or negative numbers into 0 (so the user-set values still win)', () => {
    const d = sampleToDraft({ caption: 'x', bpm: 0, duration: -1 })!;
    expect(d.bpm).toBe(0);
    expect(d.durationSec).toBe(0);
    expect(d.keyScale).toBe('');
  });
  it('is a failure when the LM gave neither style nor lyrics', () => {
    expect(sampleToDraft({ caption: '  ', lyrics: '' })).toBeNull();
    expect(sampleToDraft(null)).toBeNull();
    expect(sampleToDraft(undefined)).toBeNull();
  });
  it('keeps one of the two when only one came back', () => {
    expect(sampleToDraft({ lyrics: 'la la' })!.caption).toBe('');
    expect(sampleToDraft({ caption: 'rock' })!.lyrics).toBe('');
  });
});

describe('languageToWrite: the lyrics written from a description, on Auto', () => {
  const inPage = (page: string, dict: object) => (text: string, chosen = 'unknown') => languageToWrite(chosen, text, page, (key) => (dict as Record<string, string>)[key]);
  const french = inPage('fr', fr);
  const english = inPage('en', en);

  it('is that of the page: left to itself, the small model sang "chant joyeux r&b" in Malay, then in Dutch', () => {
    expect(french('chant joyeux r&b')).toBe('fr');
    expect(inPage('ja', ja)('明るい歌')).toBe('ja');
  });
  it('unless the description asks for another one', () => {
    expect(french('une chanson en espagnol, solaire')).toBe('es');
    expect(french('zouk en créole')).toBe('ht');
    expect(french('ballade en Chinois')).toBe('zh');
    expect(english('a slow song in French')).toBe('fr');
    expect(inPage('ru', ru)('песня на испанском языке')).toBe('es');
    expect(inPage('ja', ja)('フランス語の歌')).toBe('fr');
  });
  it('a style is not a language', () => {
    expect(french('guitare espagnole, French house, latin')).toBe('fr');
    expect(english('groovy French house with Spanish guitar')).toBe('en');
    expect(english('sung in Englishtown')).toBe('en');
  });
  it('keeps that of the page when two are asked for, or when the only one named is refused', () => {
    expect(french('couplets en français, refrain en anglais')).toBe('fr');
    expect(french('en espagnol et anglais')).toBe('fr');
    expect(french('en espagnol/anglais')).toBe('fr');
    expect(english('verses in French, chorus in Spanish')).toBe('en');
    for (const no of ['pas en anglais', 'pas chanté en anglais', 'pas de paroles en anglais', 'surtout pas en anglais !', 'not in English', "don't sing in English"]) expect(french(no), no).toBe('fr');
    expect(inPage('ru', ru)('не на английском')).toBe('ru');
    expect(inPage('ja', ja)('英語ではない歌')).toBe('ja');
  });
  it('takes the one asked for when another is refused, and a "not" about something else', () => {
    expect(french('en espagnol, pas en anglais')).toBe('es');
    expect(french('pas trop rapide, en espagnol')).toBe('es');
    expect(english('sad, not slow, in Spanish')).toBe('es');
  });
  it('takes a "sans", a "pas" or a "rien" for a refusal only when it is about the words sung', () => {
    expect(french('amour sans retour en espagnol')).toBe('es');
    expect(french('ballade pas triste en espagnol')).toBe('es');
    expect(english('love without return in Spanish')).toBe('es');
    for (const no of ['ne rien écrire en anglais', 'sans paroles en anglais', 'pas une chanson en anglais', 'pas trop de mots en anglais', 'je ne veux pas que ce soit en anglais', "I don't want it to be in English", 'no lyrics in English', 'nothing sung in English']) expect(french(no), no).toBe('fr');
    expect(english('no singing in French')).toBe('en');
  });
  it('knows every language of the menu, on the French, English and Russian pages', () => {
    const inRussian = inPage('ru', ru);
    for (const { value, key } of VOCAL_LANGUAGE_KEYS) {
      if (value === 'unknown' || value === 'la') continue;
      const nameIn = (dict: object) => (dict as Record<string, string>)[key].split(/ ?[(]/)[0].toLowerCase();
      expect(french(`une chanson en ${nameIn(fr)}`), nameIn(fr)).toBe(value);
      expect(french(`a song in ${nameIn(en)}`), nameIn(en)).toBe(value);
      expect(inRussian(`песня на языке ${nameIn(ru)}`.replace(/ий(?= |$)/g, 'ом')), nameIn(ru)).toBe(value);
    }
    expect(inRussian('песня на иврите')).toBe('he');
    expect(inRussian('песня на санскрите')).toBe('sa');
    expect(inRussian('не петь на английском')).toBe('ru');
    expect(inRussian('любовь без ответа на испанском')).toBe('es');
  });
  it('reads the English forms on every page', () => {
    expect(french('a sad song in Spanish')).toBe('es');
    expect(inPage('ja', ja)('a sad song in Spanish')).toBe('es');
    expect(inPage('ru', ru)('sung in the French language')).toBe('fr');
  });
  it('reads the other ways to say it', () => {
    expect(french('en langue espagnole')).toBe('es');
    expect(french('en langue grecque')).toBe('el');
    expect(french('en espagnol/latino')).toBe('es');
    expect(french('chante « en espagnol »')).toBe('es');
    expect(french('chante "en espagnol"')).toBe('es');
    expect(french('en mandarin')).toBe('zh');
    expect(french('en coreen')).toBe('ko');
    expect(english('in Mandarin')).toBe('zh');
    expect(french('en créole haïtien')).toBe('ht');
  });
  it('what the user chose always wins', () => {
    expect(french('une chanson en espagnol', 'it')).toBe('it');
  });
});

describe('lmLanguage', () => {
  it('lets the LM choose when the language is Auto', () => {
    expect(lmLanguage('unknown')).toBeUndefined();
    expect(lmLanguage('')).toBeUndefined();
    expect(lmLanguage('fr')).toBe('fr');
  });
});

describe('bpmFromText', () => {
  it('reads a single tempo', () => {
    expect(bpmFromText('gospel, 120 BPM, choir')).toBe(120);
    expect(bpmFromText('rock 140bpm')).toBe(140);
    expect(bpmFromText('BPM: 100')).toBe(100);
  });
  it('takes the middle of a range, with any dash', () => {
    expect(bpmFromText('Soul gospel R&B, 90–95 BPM, soulful choir')).toBe(93);
    expect(bpmFromText('90-100 bpm')).toBe(95);
    expect(bpmFromText('90 à 100 BPM')).toBe(95);
  });
  it('ignores what is not a tempo', () => {
    expect(bpmFromText('')).toBe(0);
    expect(bpmFromText('a slow song')).toBe(0);
    expect(bpmFromText('1000 BPM')).toBe(0);
    expect(bpmFromText('10 bpm')).toBe(0);
    expect(bpmFromText('in 1990 we sang')).toBe(0);
  });
  it('keeps the low end when the range is reversed or its top is absurd', () => {
    expect(bpmFromText('100-90 BPM')).toBe(100);
    expect(bpmFromText('100-900 BPM')).toBe(100);
  });
});

describe('a tempo in the description beats the LM', () => {
  it('overrides the LM bpm', () => {
    expect(sampleToDraft({ caption: 'x', bpm: 197 }, 'Soul gospel, 90–95 BPM')!.bpm).toBe(93);
  });
  it('keeps the LM bpm when the description has none', () => {
    expect(sampleToDraft({ caption: 'x', bpm: 91 }, 'Soul gospel')!.bpm).toBe(91);
  });
});

describe('the language the LM chose', () => {
  it('is carried by the draft when it is a real language', () => {
    expect(sampleToDraft({ caption: 'x', vocalLanguage: 'fr' })!.language).toBe('fr');
    expect(sampleToDraft({ caption: 'x', vocalLanguage: 'unknown' })!.language).toBeUndefined();
    expect(sampleToDraft({ caption: 'x', vocalLanguage: '' })!.language).toBeUndefined();
  });
  it('realLanguage ignores empty and unknown', () => {
    expect(realLanguage('unknown')).toBe('');
    expect(realLanguage(undefined)).toBe('');
    expect(realLanguage(' ja ')).toBe('ja');
  });
  it('fills in an Auto language, never overrides the user', () => {
    expect(effectiveLanguage('unknown', 'fr')).toBe('fr');
    expect(effectiveLanguage('', 'fr')).toBe('fr');
    expect(effectiveLanguage('en', 'fr')).toBe('en');
    expect(effectiveLanguage('unknown', undefined)).toBe('unknown');
    expect(effectiveLanguage('unknown', 'unknown')).toBe('unknown');
  });
});
