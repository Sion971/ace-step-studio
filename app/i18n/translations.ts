import { en } from './en';

export type Language = 'en' | 'zh' | 'ja' | 'ko' | 'fr' | 'ru';

export type TranslationKey = keyof typeof en;

export type Translations = Partial<Record<TranslationKey, string>>;

// Only English is in the first file (the fallback for any missing key). Each other language comes from its own file, loaded
// when it is used: the six together were about 350 KB of source in the first screen.
const LOADERS: Record<Exclude<Language, 'en'>, () => Promise<Translations>> = {
  zh: () => import('./zh').then(m => m.zh),
  ja: () => import('./ja').then(m => m.ja),
  ko: () => import('./ko').then(m => m.ko),
  fr: () => import('./fr').then(m => m.fr),
  ru: () => import('./ru').then(m => m.ru),
};

const loaded: Partial<Record<Language, Translations>> = { en };

/** The language's translations if its file has been loaded already (English always), else undefined. */
export function loadedTranslations(lang: Language): Translations | undefined {
  return loaded[lang];
}

/** Loads a language's file once; later calls give the same translations. */
export async function loadLanguage(lang: Language): Promise<Translations> {
  const have = loaded[lang];
  if (have) return have;
  const dict = await LOADERS[lang as Exclude<Language, 'en'>]();
  loaded[lang] = dict;
  return dict;
}

const LANGUAGES: readonly Language[] = ['en', 'zh', 'ja', 'ko', 'fr', 'ru'];

/** The language the interface starts in: the one saved, else French for a French browser, else English. */
export function initialLanguage(): Language {
  let stored: string | null = null;
  try { stored = localStorage.getItem('language'); } catch { /* no storage */ }
  if (stored && (LANGUAGES as readonly string[]).includes(stored)) return stored as Language;
  if (typeof navigator !== 'undefined' && navigator.language?.startsWith('fr')) return 'fr';
  return 'en';
}

// Langue par défaut du système
export const DEFAULT_LANGUAGE: Language = 'fr';
