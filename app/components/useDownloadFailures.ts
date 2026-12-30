// Says a song's download that failed (utils/downloadSong.ts), whichever button asked for it.
import { useEffect, useRef } from 'react';
import type { TranslationKey } from '../i18n/translations';
import { DOWNLOAD_FAILED_EVENT } from '../utils/downloadSong';
import type { ToastType } from './Toast';

export function useDownloadFailures(showToast: (message: string, type?: ToastType) => void, t: (key: TranslationKey) => string): void {
  const say = useRef((_key: TranslationKey) => {});
  useEffect(() => { say.current = (key) => showToast(t(key), 'error'); });
  useEffect(() => {
    const onFailed = (e: Event) => say.current((e as CustomEvent<TranslationKey>).detail);
    window.addEventListener(DOWNLOAD_FAILED_EVENT, onFailed);
    return () => window.removeEventListener(DOWNLOAD_FAILED_EVENT, onFailed);
  }, []);
}
