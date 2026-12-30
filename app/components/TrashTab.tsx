// The bin of the library: the songs, the imported audio, the projects of the editor and the LoRAs deleted in the last 30 days, to listen to, to bring
// back or to delete for good (server: services/song-trash.ts).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Sliders, SlidersHorizontal, Square, Trash2, type LucideIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { failureText } from '../services/request';
import { formatBytes } from '../services/setup-view';
import { trashApi, type Trash } from '../services/trashApi';
import { fillTemplate } from '../utils/fillTemplate';
import { AlbumCover } from './AlbumCover';
import { ConfirmDialog } from './ConfirmDialog';

/** What is neither a song nor imported audio: its icon, and what it is. */
const kindOf = (id: string): { Icon: LucideIcon; name: 'trashProject' | 'trashLora' } | null => (
  id.startsWith('project_') ? { Icon: SlidersHorizontal, name: 'trashProject' } : id.startsWith('lora_') ? { Icon: Sliders, name: 'trashLora' } : null);

interface TrashTabProps {
  /** Songs are back: the library, its playlists and its hearts are to be read again. */
  onRestored: () => void;
  /** The player of the page: one sound at a time. */
  player: { isPlaying: boolean; volume: number; pause: () => void };
}

export const TrashTab: React.FC<TrashTabProps> = ({ onRestored, player }) => {
  const { t, language } = useI18n();
  const { token } = useAuth();
  const [trash, setTrash] = useState<Trash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  /** What waits for its confirmation: a song, or the whole bin. */
  const [asked, setAsked] = useState<{ id?: string; title?: string } | null>(null);

  /** The song of the bin that plays: never in the player of the page, whose buttons act on a song of the library. */
  const [playingId, setPlayingId] = useState<string | null>(null);
  const soundRef = useRef<HTMLAudioElement | null>(null);
  const stop = useCallback(() => {
    soundRef.current?.pause();
    soundRef.current = null;
    setPlayingId(null);
  }, []);
  useEffect(() => stop, [stop]);
  useEffect(() => { if (player.isPlaying) stop(); }, [player.isPlaying, stop]);
  const listen = (id: string, url: string) => {
    stop();
    player.pause();
    setError(null);
    const sound = new Audio(url);
    sound.volume = player.volume;
    sound.onended = stop;
    soundRef.current = sound;
    setPlayingId(id);
    sound.play().catch((e: unknown) => {
      if (soundRef.current !== sound) return; // stopped before it started
      console.error('[Trash] could not be played:', e);
      stop();
      setError(t('pianoRollListenFailed'));
    });
  };

  const during = useCallback(async (work: (token: string) => Promise<void>) => {
    if (!token) return;
    setIsBusy(true);
    setError(null);
    try {
      await work(token);
      setTrash(await trashApi.list(token));
    } catch (e) {
      console.error('[Trash]', e);
      setError(failureText(e, t, (status) => `HTTP ${status}`));
    } finally {
      setIsBusy(false);
    }
  }, [token, t]);

  useEffect(() => { void during(async () => {}); }, [during]);

  const restore = (ids: string[]) => {
    if (playingId && ids.includes(playingId)) stop();
    let left = 0;
    return during(async (tok) => {
      left = (await trashApi.restore(ids, tok)).failed;
      onRestored();
    }).then(() => { if (left > 0) setError(fillTemplate(t('trashNotRestored'), { count: left })); });
  };

  const remove = (ids?: string[]) => {
    setAsked(null);
    if (playingId && (!ids || ids.includes(playingId))) stop();
    let left = 0;
    void during(async (tok) => { left = (await trashApi.empty(tok, ids)).failed; }).then(() => { if (left > 0) setError(fillTemplate(t('trashFilesInUse'), { count: left })); });
  };

  const songs = trash?.songs ?? [];
  const small = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50';
  return (
    <div className="space-y-3" data-trash>
      {error && <div role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</div>}
      {trash && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {songs.length === 0 ? t('trashEmpty') : fillTemplate(t('trashIntro'), { days: trash.days, size: formatBytes(trash.bytes, language) })}
          </p>
          {songs.length > 0 && (
            <div className="flex gap-2">
              <button className={`${small} bg-zinc-100 dark:bg-white/10 text-zinc-900 dark:text-white hover:bg-zinc-200 dark:hover:bg-white/20`} disabled={isBusy} onClick={() => void restore(songs.map((s) => s.id))}>
                <RotateCcw size={14} />{t('trashRestoreAll')}
              </button>
              <button className={`${small} text-red-600 dark:text-red-400 hover:bg-red-500/10`} disabled={isBusy} onClick={() => setAsked({})}>
                <Trash2 size={14} />{t('trashEmptyNow')}
              </button>
            </div>
          )}
        </div>
      )}
      {songs.map((song) => {
        const kind = kindOf(song.id);
        return (
          <div key={song.id} className="flex items-center gap-4 p-3 rounded-lg border border-zinc-200 dark:border-white/5 bg-white dark:bg-zinc-900/40">
            {kind
              ? <div className="w-10 h-10 rounded flex items-center justify-center bg-zinc-100 dark:bg-white/10 text-zinc-500"><kind.Icon size={18} /></div>
              : song.cover_url
              ? <img src={song.cover_url} className="w-10 h-10 rounded object-cover opacity-70" alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
              : <AlbumCover seed={song.id} size="sm" className="w-10 h-10 opacity-70" />}
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-zinc-900 dark:text-white truncate">{song.title}</div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                {kind && `${t(kind.name)} • `}{formatBytes(song.bytes, language)} • {song.days_left <= 1 ? t('trashLastDay') : fillTemplate(t('trashDaysLeft'), { days: song.days_left })}
              </div>
            </div>
            {song.audio_url && (
              <button className="p-2 rounded-full text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-white/10 transition-colors"
                aria-label={playingId === song.id ? t('bakeStop') : t('play')} title={playingId === song.id ? t('bakeStop') : t('play')}
                onClick={() => (playingId === song.id ? stop() : listen(song.id, song.audio_url!))}>
                {playingId === song.id ? <Square size={16} /> : <Play size={16} />}
              </button>
            )}
            <button className={`${small} bg-zinc-100 dark:bg-white/10 text-zinc-900 dark:text-white hover:bg-zinc-200 dark:hover:bg-white/20`} disabled={isBusy} onClick={() => void restore([song.id])}>
              <RotateCcw size={14} />{t('trashRestore')}
            </button>
            <button className="p-2 rounded-full text-zinc-500 hover:text-red-600 hover:bg-zinc-200 dark:hover:bg-white/5 transition-colors disabled:opacity-50" disabled={isBusy}
              aria-label={t('trashDeleteForGood')} title={t('trashDeleteForGood')} onClick={() => setAsked({ id: song.id, title: song.title })}>
              <Trash2 size={16} />
            </button>
          </div>
        );
      })}
      <ConfirmDialog
        isOpen={asked !== null}
        title={asked?.id ? t('trashDeleteForGood') : t('trashEmptyNow')}
        message={asked?.id ? fillTemplate(t('trashDeleteConfirm'), { title: asked.title ?? '' }) : fillTemplate(t('trashEmptyConfirm'), { count: songs.length })}
        confirmLabel={asked?.id ? t('trashDeleteForGood') : t('trashEmptyNow')}
        onConfirm={() => remove(asked?.id ? [asked.id] : undefined)}
        onCancel={() => setAsked(null)}
      />
    </div>
  );
};
