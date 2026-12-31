import { en } from '../i18n/en';
import type { TranslationKey } from '../i18n/translations';
import { VOCAL_LANGUAGE_KEYS } from '../components/VocalSettings';

type NameOf = (key: TranslationKey) => string;
/** How one language is asked for in a text: the word before its name, what refuses it, its names and their code. */
interface Reader { before: string; refused: RegExp; names: Map<string, string> }

/** Usual names the menu does not show. */
const OTHER_NAMES: Record<string, Record<string, string>> = {
  en: { mandarin: 'zh', creole: 'ht', farsi: 'fa', castilian: 'es' },
  fr: { mandarin: 'zh', creole: 'ht', farsi: 'fa', castillan: 'es', hollandais: 'nl' },
  ru: { креольском: 'ht' },
};

const noAccent = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** « Chinois (Mandarin) » → « chinois ». */
const shortName = (name: string) => name.split(/ ?[(（]/)[0].toLowerCase();

/** The names of the menu, each with its code, in the forms `forms` gives. Latin is left out: nearly always the style of music. */
function namesFrom(nameOf: NameOf, forms: (name: string) => string[], others: Record<string, string> = {}): Map<string, string> {
  const names = new Map(Object.entries(others));
  for (const { value, key } of VOCAL_LANGUAGE_KEYS) {
    if (value !== 'unknown' && value !== 'la') for (const form of forms(shortName(nameOf(key)))) names.set(form, value);
  }
  return names;
}

// « en langue espagnole »: the feminine of each name goes with it.
const feminine = (name: string) => (name === 'grec' ? 'grecque' : /[cç]$/.test(name) ? `${name.slice(0, -1)}que` : /en$/.test(name) ? `${name}ne` : `${name}e`);

// A refusal is about the words sung ("pas en anglais", "sans paroles en anglais"): "sans retour en espagnol" asks for Spanish.
const SUNG_FR = '(?:chant\\w*|chanson|chansons|paroles?|textes?|mots?|voix|couplets?|refrains?|ecri\\w*)';
const SUNG_EN = '(?:sing|sung|singing|songs?|lyrics?|words?|texts?|vocals?|voices?|verses?|chorus|writ\\w*)';
const SUNG_RU = '(?:петь|пой|пойте|по[её]т\\S*|песн\\S*|пени\\S*|слов\\S*|текст\\S*|голос\\S*|вокал\\S*|писать|пиши\\S*)';

const ENGLISH = (): Reader => ({
  before: ' in (?:the )?',
  refused: new RegExp(`(?: not| no| never| nothing| without| don t| dont)(?: any| only| a| the| be| too many| too much| want (?:it|this|that)(?: to be)?)?(?: ${SUNG_EN})?$`),
  names: namesFrom((key) => en[key], (name) => [name], OTHER_NAMES.en),
});

function readerOf(page: string, nameOf: NameOf): Reader | null {
  if (page === 'fr') return {
    before: ' en (?:langue )?',
    refused: new RegExp(`(?: pas| non| sans| jamais| rien| ni| aucune?)(?: de| d| une?| des| les?| la| trop d[e]?| que (?:ce|ca|cela|elle) soit)?(?: ${SUNG_FR})?$`),
    names: namesFrom(nameOf, (name) => [noAccent(name), feminine(noAccent(name))], OTHER_NAMES.fr),
  };
  if (page === 'ru') return {
    before: ' на (?:языке )?',
    refused: new RegExp(`(?: не| без| ничего не)(?: ${SUNG_RU})?$`),
    names: namesFrom(nameOf, (name) => [name.replace(/ий(?= |$)/g, 'ом'), ...(name.endsWith('т') ? [`${name}е`] : [])], OTHER_NAMES.ru),
  };
  return null;
}

/** Only as a language ("in French", "en espagnol et anglais"): "French house" and "guitare espagnole" are styles. */
function read(text: string, { before, refused, names }: Reader): string[] {
  const name = `(${[...names.keys()].sort((a, b) => b.length - a.length).join('|')})(?= )`;
  const asked = new RegExp(before + name + '(?! (?:style|house))', 'g');
  const andAnother = new RegExp(`^ (?:(?:,|/|et|and|or|ou|puis|then|и|или) )+${name}`);
  const found: string[] = [];
  for (const match of text.matchAll(asked)) {
    if (refused.test(text.slice(0, match.index))) continue;
    found.push(names.get(match[1])!);
    let rest = text.slice(match.index + match[0].length);
    for (let next = andAnother.exec(rest); next; next = andAnother.exec(rest)) {
      found.push(names.get(next[1])!);
      rest = rest.slice(next[0].length);
    }
  }
  return found;
}

/** Chinese, Japanese, Korean: the name of a language is a word of its own, wherever it stands. */
function readAsian(text: string, nameOf: NameOf): string[] {
  const names = namesFrom(nameOf, (name) => [name]);
  const found: string[] = [];
  let left = text;
  for (const name of [...names.keys()].sort((a, b) => b.length - a.length)) {
    for (let at = left.indexOf(name); at >= 0; at = left.indexOf(name)) {
      const after = left.slice(at + name.length);
      const isRefused = /(?:不要|不用|别用|不是|不唱|非)$/.test(left.slice(0, at)) || /^(?:で?(?:は|じゃ)?な[いくし]|じゃな|以外|(?:가|는|로)? ?(?:말고|아닌|아니|없이|제외))/.test(after);
      if (!isRefused) found.push(names.get(name)!);
      left = `${left.slice(0, at)}#${after}`;
    }
  }
  return found;
}

/**
 * The languages a description asks to sing in, in the words of the page or in English. One that is refused ("pas en anglais") is not
 * asked for.
 */
export function askedLanguages(text: string, page: string, nameOf: NameOf): string[] {
  const lower = text.toLowerCase();
  // Punctuation separates ("sad, not slow, in Spanish"); quotes, apostrophes and dashes do not.
  const words = ` ${lower.replace(/[.,;:!?()]+/g, ' , ').replace(/[/|+&]+/g, ' / ').replace(/["'«»“”‘’…–—]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const reader = readerOf(page, nameOf);
  const found = read(noAccent(words), ENGLISH());
  if (reader) found.push(...read(page === 'fr' ? noAccent(words) : words, reader));
  else if (page !== 'en') found.push(...readAsian(lower, nameOf));
  return [...new Set(found)];
}
