// Two languages chosen in a row, faster than their files arrive: the last one chosen is the one shown, whatever order
// the files come in. The French file is held back here until the Japanese one has arrived.
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let releaseFrench: () => void = () => {};
const frenchHeld = new Promise<void>(resolve => { releaseFrench = resolve; });
vi.mock('./fr', async (importOriginal) => {
  await frenchHeld;
  return importOriginal();
});

import { I18nProvider, useI18n } from '../context/I18nContext';
import { en } from './en';
import { ja } from './ja';

afterEach(() => localStorage.clear());

describe('choosing two languages in a row', () => {
  it('shows the last one chosen even when the first one\'s file arrives after it', async () => {
    localStorage.setItem('language', 'en');
    let choose: (lang: 'fr' | 'ja') => void = () => {};
    const Probe = () => {
      const { t, language, setLanguage } = useI18n();
      choose = setLanguage;
      return <span data-lang={language}>{t('create')}</span>;
    };
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><Probe /></I18nProvider>); });
    expect(container.textContent).toBe(en.create);

    await act(async () => { choose('fr'); choose('ja'); });
    await act(async () => { await new Promise(r => setTimeout(r, 50)); }); // Japanese arrives, French is still held
    expect(container.textContent).toBe(ja.create);

    await act(async () => { releaseFrench(); await new Promise(r => setTimeout(r, 50)); });
    expect(container.querySelector('span')!.dataset.lang).toBe('ja');
    expect(container.textContent).toBe(ja.create);
    expect(localStorage.getItem('language')).toBe('ja');
    act(() => root.unmount());
  });
});
