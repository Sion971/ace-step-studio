import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Song } from '../types';
import type { TranslationKey } from '../i18n/translations';
import { keyShiftSemitones, MASHUP_STEMS, tempoRatio, type MashupStem } from '../utils/mashup';
import type { MashupChoice } from './useAudioSource';

// Mashup mode of the Create panel: song A is the source loaded; here the user picks song B, the parts kept from each
// song, and how B goes onto A (A's tempo and key, B's start and volume). The server separates and mixes
// (routes/referenceTrack.ts /mashup); the result becomes the source.

const STEM_LABEL: Record<MashupStem, TranslationKey> = {
  drums: 'trackDrums',
  bass: 'trackBass',
  other: 'stemOther',
  vocals: 'trackVocals',
};

interface MashupOptionsProps {
  /** Song A, the source (its details when known). */
  aSong?: Pick<Song, 'bpm' | 'keyScale'> | null;
  /** The songs that can be B (with an audio). */
  songs: Song[];
  busy: boolean;
  onMake: (choice: MashupChoice) => void;
  t: (key: TranslationKey) => string;
}

const chip = (on: boolean) =>
  `px-2 py-0.5 rounded-md border transition-colors ${on
    ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
    : 'border-zinc-300 dark:border-white/10 text-zinc-500 dark:text-zinc-400 hover:border-pink-400'}`;

export const MashupOptions: React.FC<MashupOptionsProps> = ({ aSong, songs, busy, onMake, t }) => {
  const [b, setB] = useState<Song | null>(null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [aStems, setAStems] = useState<MashupStem[]>(['drums', 'bass']);
  const [bStems, setBStems] = useState<MashupStem[]>(['other']);
  const [syncTempo, setSyncTempo] = useState(true);
  const [transpose, setTranspose] = useState(true);
  const [offset, setOffset] = useState(0);
  const [volume, setVolume] = useState(100);

  const ratio = b ? tempoRatio(aSong?.bpm, b.bpm) : null;
  const shift = b ? keyShiftSemitones(b.keyScale, aSong?.keyScale) : null;
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return songs.filter(s => !q || s.title.toLowerCase().includes(q) || (s.style ?? '').toLowerCase().includes(q)).slice(0, 30);
  }, [songs, query]);

  const toggle = (list: MashupStem[], set: (l: MashupStem[]) => void, stem: MashupStem) =>
    set(list.includes(stem) ? list.filter(s => s !== stem) : [...list, stem]);

  const ready = Boolean(b?.audioUrl) && aStems.length > 0 && bStems.length > 0 && !busy;
  const make = () => {
    if (!b?.audioUrl || !ready) return;
    onMake({
      bUrl: b.audioUrl,
      bTitle: b.title,
      aStems,
      b: {
        stems: bStems,
        tempoRatio: syncTempo && ratio ? Number(ratio.toFixed(4)) : 1,
        semitones: transpose && shift ? shift : 0,
        offset,
        volume: volume / 100,
      },
    });
  };

  const stemRow = (label: string, list: MashupStem[], set: (l: MashupStem[]) => void, testId: string) => (
    <div className="flex flex-wrap items-center gap-1.5" data-testid={testId}>
      <span className="text-zinc-500 mr-1 w-20 shrink-0">{label}</span>
      {MASHUP_STEMS.map(stem => (
        <button key={stem} type="button" aria-pressed={list.includes(stem)} disabled={busy}
          onClick={() => toggle(list, set, stem)} className={chip(list.includes(stem))}>
          {t(STEM_LABEL[stem])}
        </button>
      ))}
    </div>
  );

  return (
    <div className="px-2 space-y-2 text-[11px]" data-mashup-options>
      {/* Song B */}
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="text-zinc-500 w-20 shrink-0">{t('mashupSongB')}</span>
          {b ? (
            <>
              <span className="truncate font-medium text-zinc-800 dark:text-zinc-200" data-testid="mashup-b-title">{b.title}</span>
              <span className="text-zinc-500 shrink-0">{[b.bpm ? `${b.bpm} BPM` : '', b.keyScale ?? ''].filter(Boolean).join(' · ')}</span>
              <button type="button" disabled={busy} onClick={() => { setB(null); setPicking(true); }}
                className="ml-auto shrink-0 text-zinc-500 hover:text-pink-500" aria-label={t('mashupChangeB')} title={t('mashupChangeB')}>
                <X size={12} />
              </button>
            </>
          ) : (
            <button type="button" disabled={busy} onClick={() => setPicking(p => !p)}
              className="px-2 py-0.5 rounded-md border border-pink-500 text-pink-600 dark:text-pink-300 hover:bg-pink-500/10"
              data-testid="mashup-pick-b">
              {t('mashupPickB')}
            </button>
          )}
        </div>
        {picking && !b && (
          <div className="rounded-lg border border-zinc-200 dark:border-white/10 overflow-hidden" data-testid="mashup-b-list">
            <div className="flex items-center gap-1.5 px-2 py-1 border-b border-zinc-200 dark:border-white/10">
              <Search size={11} className="text-zinc-400" />
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('mashupSearch')}
                className="flex-1 bg-transparent outline-none text-[11px]" autoFocus />
            </div>
            <div className="max-h-40 overflow-y-auto">
              {found.length === 0 && <div className="px-2 py-1.5 text-zinc-500">{t('mashupNoSong')}</div>}
              {found.map(song => (
                <button key={song.id} type="button" onClick={() => { setB(song); setPicking(false); setQuery(''); }}
                  className="w-full flex items-center gap-2 px-2 py-1 text-left hover:bg-pink-500/10">
                  <span className="truncate text-zinc-800 dark:text-zinc-200">{song.title}</span>
                  <span className="ml-auto shrink-0 text-zinc-500">{[song.bpm ? `${song.bpm} BPM` : '', song.keyScale ?? ''].filter(Boolean).join(' · ')}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Parts kept from each song (vocals left out by default: the mashup is an instrumental) */}
      {stemRow(t('mashupSongA'), aStems, setAStems, 'mashup-a-stems')}
      {stemRow(t('mashupSongB'), bStems, setBStems, 'mashup-b-stems')}

      {/* How B goes onto A */}
      {b && (
        <div className="space-y-1.5" data-testid="mashup-timing">
          <label className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" checked={syncTempo && ratio !== null} disabled={busy || ratio === null}
              onChange={e => setSyncTempo(e.target.checked)} />
            {t('mashupSyncTempo')}
            <span className="text-zinc-500">
              {ratio === null ? `(${t('mashupTempoUnknown')})` : `(${b.bpm} → ${Math.round(Number(b.bpm) * ratio)} BPM)`}
            </span>
          </label>
          <label className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" checked={transpose && shift !== null} disabled={busy || shift === null || shift === 0}
              onChange={e => setTranspose(e.target.checked)} />
            {t('mashupTranspose')}
            <span className="text-zinc-500">
              {shift === null ? `(${t('mashupKeyUnknown')})` : shift === 0 ? `(${t('mashupSameKey')})` : `(${shift > 0 ? '+' : ''}${shift} ${t('mashupSemitones')})`}
            </span>
          </label>
          <div className="flex items-center gap-2">
            <span className="text-zinc-500 w-20 shrink-0">{t('mashupStart')}</span>
            <input type="number" step={0.5} min={-60} max={60} value={offset} disabled={busy}
              onChange={e => setOffset(Math.max(-60, Math.min(60, Number(e.target.value) || 0)))}
              className="w-16 rounded-md border border-zinc-300 dark:border-white/10 bg-transparent px-1.5 py-0.5"
              data-testid="mashup-offset" />
            <span className="text-zinc-500">s</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-zinc-500 w-20 shrink-0">{t('mashupVolume')}</span>
            <input type="range" min={0} max={150} step={5} value={volume} disabled={busy}
              onChange={e => setVolume(Number(e.target.value))} className="flex-1 accent-pink-500" data-testid="mashup-volume" />
            <span className="w-9 text-right text-zinc-500">{volume} %</span>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <button type="button" disabled={!ready} onClick={make} data-testid="mashup-make"
          className="px-2 py-0.5 rounded-md border border-pink-500 text-pink-600 dark:text-pink-300 hover:bg-pink-500/10 disabled:opacity-40 disabled:cursor-not-allowed">
          {t('mashupMake')}
        </button>
        <span className="text-zinc-500 leading-snug">{t('mashupHint')}</span>
      </div>
    </div>
  );
};
