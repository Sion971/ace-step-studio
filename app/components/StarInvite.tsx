// A small card that asks for a star on GitHub: once some songs are made, never over the work under way. The answer is kept in this browser;
// nothing is sent anywhere.
import React, { useEffect, useRef, useState } from 'react';
import { Star, X } from 'lucide-react';
import { useI18n } from '../context/I18nContext';

const PROJECT_URL = 'https://github.com/Sion971/ace-step-studio';
const KEY = 'starInvite';
const SONGS = 5;
const LATER_MS = 14 * 86_400_000;
const TIMES = 3; // shown at most

interface Answer { isOver?: boolean; times: number; last: number }

function readAnswer(): Answer {
  try {
    const { isOver, times, last } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Answer>;
    return { isOver: isOver === true, times: Number(times) || 0, last: Number(last) || 0 };
  } catch {
    return { isOver: true, times: 0, last: 0 }; // unreadable: better not to ask than to ask each time
  }
}

function keep(answer: Answer): void {
  try { localStorage.setItem(KEY, JSON.stringify(answer)); } catch { /* private window */ }
}

export const StarInvite: React.FC<{ /** Finished songs of the user. */ songCount: number }> = ({ songCount }) => {
  const { t } = useI18n();
  const [isDue, setIsDue] = useState(() => {
    const { isOver, times, last } = readAnswer();
    return !isOver && times < TIMES && Date.now() - last >= LATER_MS;
  });
  const isShown = isDue && songCount >= SONGS;
  // Counted when it is shown: left without an answer, it would come back at each opening.
  const isCounted = useRef(false);
  useEffect(() => {
    if (!isShown || isCounted.current) return;
    isCounted.current = true;
    keep({ times: readAnswer().times + 1, last: Date.now() });
  }, [isShown]);
  if (!isShown) return null;

  const answer = (isOver: boolean) => {
    setIsDue(false);
    if (isOver) keep({ ...readAnswer(), isOver });
  };
  const quiet = 'px-2 py-1.5 rounded-lg text-xs text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors';
  return (
    <aside data-testid="star-invite" aria-label={t('starTitle')}
      className="fixed right-4 bottom-28 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-zinc-200 dark:border-white/10 bg-white dark:bg-zinc-900 shadow-2xl p-4 space-y-2">
      <div className="flex items-start gap-2">
        <Star size={18} className="mt-0.5 shrink-0 text-amber-500" />
        <p className="flex-1 text-sm font-semibold text-zinc-900 dark:text-white">{t('starTitle')}</p>
        <button type="button" onClick={() => answer(false)} aria-label={t('analysisClose')} title={t('analysisClose')} className="p-1 -m-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-white"><X size={14} /></button>
      </div>
      <p className="text-xs text-zinc-600 dark:text-zinc-300">{t('starText')}</p>
      <div className="flex flex-wrap items-center gap-1">
        <a href={PROJECT_URL} target="_blank" rel="noopener noreferrer" onClick={() => answer(true)}
          className="mr-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-pink-600 hover:bg-pink-700 transition-colors">{t('starGive')}</a>
        <button type="button" onClick={() => answer(false)} className={quiet}>{t('starLater')}</button>
        <button type="button" onClick={() => answer(true)} className={quiet}>{t('starNever')}</button>
      </div>
    </aside>
  );
};
