import React, { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { initialLanguage, loadLanguage, loadedTranslations, Language, TranslationKey } from '../i18n/translations';
import { en } from '../i18n/en';

interface I18nContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: TranslationKey) => string;
}

const I18nContext = createContext<I18nContextType | undefined>(undefined);

export const I18nProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  // The language saved at start is loaded before the interface is drawn (index.tsx). If it is not there yet (a test, a
  // file that failed to load), English shows until it arrives.
  const [language, setLanguageState] = useState<Language>(initialLanguage);
  const [, setLoadedCount] = useState(0);
  const dict = loadedTranslations(language);
  useEffect(() => {
    if (!dict) void loadLanguage(language).then(() => setLoadedCount(n => n + 1), () => { /* stays in English */ });
  }, [language, dict]);

  // A language chosen in the settings replaces the current one once its file has arrived (no English in between).
  // Only the last one chosen is applied: two choices in a row whose files arrive in the other order end on the last one.
  const requestedRef = useRef<Language | null>(null);
  const handleSetLanguage = (lang: Language) => {
    localStorage.setItem('language', lang);
    requestedRef.current = lang;
    const apply = () => { if (requestedRef.current === lang) setLanguageState(lang); };
    void loadLanguage(lang).then(apply, apply);
  };

  const t = (key: TranslationKey): string => {
    // Repli en cascade : langue courante → anglais → clé brute. Sans le maillon
    // anglais, une clé absente d'une traduction remontait telle quelle ; comme
    // une chaîne non vide est truthy, les `|| fallback` des composants ne se
    // déclenchaient jamais et l'identifiant technique s'affichait à l'écran.
    return dict?.[key] || en[key] || key;
  };

  return (
    <I18nContext.Provider value={{ language, setLanguage: handleSetLanguage, t }}>
      {children}
    </I18nContext.Provider>
  );
};

export const useI18n = () => {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return context;
};
