// The "Backup" section of the Settings: one button that downloads the whole library as a .tar (see
// server/src/routes/backup.ts). The session token cannot ride on a plain link, and fetching gigabytes in JavaScript would hold
// them in memory: the page asks for a one-time ticket, then starts the download through a link marked `download`.
// Not window.location: that starts leaving the page, and the browser closes the page's presence connection
// (services/presence.ts) — with the desktop launcher's quit-on-close, the Studio then stopped itself 20 s into the download.
import React, { useState } from 'react';
import { Archive, Download, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { backupApi } from '../services/api';

/** Starts a download without leaving the page. */
export function downloadThroughLink(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

interface Props {
  /** How the download is started; replaceable for tests. */
  startDownload?: (url: string) => void;
}

export const LibraryBackupSection: React.FC<Props> = ({ startDownload = downloadThroughLink }) => {
  const { token } = useAuth();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const exportLibrary = async () => {
    if (!token || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { ticket } = await backupApi.ticket(token);
      startDownload(`/api/backup/export?ticket=${encodeURIComponent(ticket)}`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-zinc-900 dark:text-white">
        <Archive size={20} />
        <h3 className="font-semibold">{t('backupSection')}</h3>
      </div>
      <div className="pl-7 space-y-3">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{t('backupDescription')}</p>
        <button
          type="button"
          data-testid="export-library"
          onClick={exportLibrary}
          disabled={busy}
          className="inline-flex items-center gap-2 px-4 py-2 bg-zinc-800 dark:bg-zinc-700 text-white rounded-lg text-sm font-medium hover:bg-zinc-700 dark:hover:bg-zinc-600 transition-colors disabled:opacity-60"
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
          {t('exportLibrary')}
        </button>
        <p className="text-xs text-zinc-400 dark:text-zinc-500">{t('exportLibraryHint')}</p>
        {failed && (
          <p role="alert" className="text-xs text-red-500">{t('exportLibraryFailed')}</p>
        )}
      </div>
    </div>
  );
};
