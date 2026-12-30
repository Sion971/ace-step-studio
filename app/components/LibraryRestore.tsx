// Settings → Backup → "Restore a backup": see server/src/services/library-restore.ts. The archive is sent and checked, the page shows
// what it holds, and the change is made at the next start of the Studio.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { History, Loader2, Trash2, Undo2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { backupApi, type RestoreStatus } from '../services/api';
import { failureText } from '../services/request';
import { diskFullText } from '../utils/diskFull';
import { fillTemplate } from '../utils/fillTemplate';
import { ConfirmDialog } from './ConfirmDialog';

const BUTTON = 'inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-60';
const PLAIN = `${BUTTON} bg-zinc-800 dark:bg-zinc-700 text-white hover:bg-zinc-700 dark:hover:bg-zinc-600`;
const QUIET = `${BUTTON} text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-white/10`;

export const LibraryRestore: React.FC = () => {
  const { token } = useAuth();
  const { t, language } = useI18n();
  const [status, setStatus] = useState<RestoreStatus | null>(null);
  /** The share of the archive sent; null when none is. */
  const [sent, setSent] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [toForget, setToForget] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef<AbortController | null>(null);

  const run = useCallback(async (action: () => Promise<RestoreStatus>) => {
    setError('');
    try {
      setStatus(await action());
    } catch (e) {
      const { code } = e as { code?: string };
      if (code !== 'cancelled') setError(diskFullText(e, t) ?? (code === 'not_a_backup' ? t('restoreNotBackup') : failureText(e, t, '')));
    }
  }, [t]);

  useEffect(() => {
    let left = false;
    if (token) backupApi.restoreStatus(token).then((s) => { if (!left) setStatus(s); }).catch(() => { /* the button says why */ });
    return () => { left = true; };
  }, [token]);
  // The Settings closed while the archive is sent: the server throws away what it has.
  useEffect(() => () => sendingRef.current?.abort(), []);

  if (!token) return null;

  const send = async (file: File) => {
    const sending = new AbortController();
    sendingRef.current = sending;
    setSent(0);
    await run(async () => {
      await backupApi.restoreRoom(file.size, token);
      return backupApi.sendBackup(file, token, setSent, sending.signal);
    });
    setSent(null);
    sendingRef.current = null;
  };

  const size = (bytes: number) => (bytes / 1024 ** 3).toFixed(bytes >= 1024 ** 3 ? 1 : 2);
  const date = (iso: string) => new Date(iso).toLocaleString(language, { dateStyle: 'long', timeStyle: 'short' });
  const checked = status?.checked;

  return (
    <div className="pl-7 space-y-3" data-testid="library-restore">
      <input
        ref={inputRef} type="file" accept=".tar,application/x-tar" className="hidden"
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void send(file); }}
      />
      {sent !== null ? (
        <div className="flex items-center gap-3 text-sm text-zinc-600 dark:text-zinc-300">
          <Loader2 size={16} className="animate-spin" />
          <span>{t('restoreReading')} {Math.round(sent * 100)}%</span>
          <button type="button" className={QUIET} onClick={() => sendingRef.current?.abort()}>{t('cancel')}</button>
        </div>
      ) : checked || status?.asked ? (
        <div className="rounded-lg border border-zinc-200 dark:border-white/10 p-3 space-y-2 text-sm text-zinc-600 dark:text-zinc-300">
          {checked ? (
            <>
              {checked.made && <p className="font-medium text-zinc-900 dark:text-white">{fillTemplate(t('restoreMade'), { date: date(checked.made), version: checked.version ?? '?' })}</p>}
              <p>{fillTemplate(t('restoreCounts'), {
                songs: checked.songs, playlists: checked.playlists, projects: checked.projects, loras: checked.loras.length, size: size(checked.bytes),
              })}</p>
              {checked.withoutFile > 0 && <p className="text-amber-600 dark:text-amber-400">{fillTemplate(t('restoreWithoutFile'), { count: checked.withoutFile })}</p>}
            </>
          ) : <p className="font-medium text-zinc-900 dark:text-white">{t('restoreGoingBack')}</p>}
          <p className={status?.asked ? 'font-medium text-pink-600 dark:text-pink-400' : ''}>{t(status?.asked ? 'restoreAsked' : 'restoreReplaces')}</p>
          <div className="flex flex-wrap gap-2">
            {!status?.asked && (
              <button type="button" className={PLAIN} data-testid="restore-confirm" onClick={() => void run(() => backupApi.restoreConfirm(token))}>{t('restoreConfirm')}</button>
            )}
            <button type="button" className={QUIET} data-testid="restore-cancel" onClick={() => void run(() => backupApi.restoreCancel(token))}>{t('cancel')}</button>
          </div>
        </div>
      ) : (
        <button type="button" className={PLAIN} data-testid="restore-library" onClick={() => inputRef.current?.click()}>
          <History size={16} /> {t('restoreLibrary')}
        </button>
      )}
      <p className="text-xs text-zinc-400 dark:text-zinc-500">{t('restoreHint')}</p>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {status?.failed && (
        <p role="alert" className="text-xs text-red-500">
          {fillTemplate(t('restoreFailed'), { message: status.failed })}
          <button type="button" data-testid="restore-failed-close" className="ml-2 align-middle hover:opacity-70" aria-label={t('analysisClose')} title={t('analysisClose')} onClick={() => void run(() => backupApi.restoreCancel(token))}><X size={12} /></button>
        </p>
      )}

      {status?.previous.map((library) => (
        <div key={library.name} className="flex flex-wrap items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
          <span className="flex-1 min-w-48">{fillTemplate(t('restorePrevious'), { date: date(library.at), size: size(library.bytes) })}</span>
          <button type="button" className={QUIET} disabled={sent !== null || status.goingBackTo === library.name} onClick={() => void run(() => backupApi.goBack(library.name, token))}>
            <Undo2 size={14} /> {t('restoreGoBack')}
          </button>
          <button type="button" className={QUIET} disabled={sent !== null} aria-label={t('delete')} title={t('delete')} onClick={() => setToForget(library.name)}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <ConfirmDialog
        isOpen={toForget !== null} title={t('delete')} message={t('restoreForgetConfirm')}
        onCancel={() => setToForget(null)}
        onConfirm={() => { const name = toForget!; setToForget(null); void run(() => backupApi.forgetPrevious(name, token)); }}
      />
    </div>
  );
};
