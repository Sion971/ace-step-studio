// Only the language in use is loaded: English is always there (the fallback for a missing key), the five others each come
// from their own file when chosen. The language saved at start is loaded before the interface is drawn (index.tsx), so the
// screen never shows English for a moment; a language chosen later replaces the current one once its file has arrived.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { initialLanguage, loadLanguage, loadedTranslations } from './translations';
import { I18nProvider, useI18n } from '../context/I18nContext';
import { en } from './en';
import { fr } from './fr';
import { ja } from './ja';

const here = path.dirname(fileURLToPath(import.meta.url));

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('one language at a time', () => {
  it('translations.ts imports no language but English', () => {
    const src = readFileSync(path.join(here, 'translations.ts'), 'utf8');
    for (const lang of ['zh', 'ja', 'ko', 'fr', 'ru']) {
      expect(new RegExp(`^import (?!type )[^;]*from '\\./${lang}';`, 'm').test(src), lang).toBe(false);
    }
  });

  it('loads a language once, then gives it at once', async () => {
    expect(loadedTranslations('en')).toBe(en);
    expect(await loadLanguage('fr')).toBe(fr);
    expect(loadedTranslations('fr')).toBe(fr);
  });

  it('starts in the saved language, else French for a French browser, else English', () => {
    localStorage.setItem('language', 'ja');
    expect(initialLanguage()).toBe('ja');
    localStorage.setItem('language', 'xx');
    vi.stubGlobal('navigator', { language: 'fr-FR' });
    expect(initialLanguage()).toBe('fr');
    vi.stubGlobal('navigator', { language: 'de-DE' });
    expect(initialLanguage()).toBe('en');
  });
});

describe('I18nProvider', () => {
  const Probe = () => {
    const { t, language, setLanguage } = useI18n();
    return <button data-lang={language} onClick={() => setLanguage('ja')}>{t('create')}</button>;
  };
  const render = async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><Probe /></I18nProvider>); });
    return { container, root, button: () => container.querySelector('button')! };
  };

  it('shows the saved language from the first frame once it was loaded before', async () => {
    localStorage.setItem('language', 'fr');
    await loadLanguage('fr');
    const { button, root } = await render();
    expect(button().textContent).toBe(fr.create);
    act(() => root.unmount());
  });

  it('keeps the current language until the chosen one has arrived, then switches and saves it', async () => {
    localStorage.setItem('language', 'fr');
    await loadLanguage('fr');
    const { button, root } = await render();
    await act(async () => { button().click(); });
    await act(async () => { await loadLanguage('ja'); });
    expect(button().textContent).toBe(ja.create);
    expect(button().dataset.lang).toBe('ja');
    expect(localStorage.getItem('language')).toBe('ja');
    act(() => root.unmount());
  });
});

describe('t', () => {
  it('keeps the same function while the language stays, and a new one when it changes', async () => {
    localStorage.setItem('language', 'en');
    const seen: Array<(k: any) => string> = [];
    let choose: (l: 'ja') => void = () => {};
    let bump: () => void = () => {};
    const Probe = () => {
      const { t, setLanguage } = useI18n();
      seen.push(t); choose = setLanguage;
      return null;
    };
    const Outer = () => { // the provider itself draws again, as when what holds it changes
      const [n, setN] = React.useState(0);
      bump = () => setN(m => m + 1);
      return <I18nProvider><Probe key={n % 1} /><span>{n}</span></I18nProvider>;
    };
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Outer />); });
    await act(async () => { bump(); });
    expect(seen[seen.length - 1]).toBe(seen[0]); // a render without a language change keeps t
    await act(async () => { choose('ja'); await loadLanguage('ja'); });
    expect(seen[seen.length - 1]).not.toBe(seen[0]);
    expect(seen[seen.length - 1]('create')).toBe(ja.create);
    act(() => root.unmount());
  });
});
