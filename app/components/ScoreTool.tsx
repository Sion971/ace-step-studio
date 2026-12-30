// components/ScoreTool.tsx
//
// The Tools page's "Sheet music": a song of the library or an audio file, then one click. It chains what was four windows: the
// tempo measured for an import that has none, the separation of the stems, the conversion to MIDI (the piano roll does it) and
// the score, which opens beside the piano roll. Closing the score leaves the roll, to correct the notes and open it again.

import React, { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Check, FileMusic, Loader2, Music2, Upload } from 'lucide-react';
import type { Song } from '../types';
import { useI18n } from '../context/I18nContext';
import { analyzeAudio, timeSignatureValue } from '../services/audioAnalysis';
import { separateStems, stemLabel } from '../services/separateStems';
import { uploadToSong, type UploadTrackLike } from '../services/uploadSong';
import { retryOnce } from './lazyPages';
import { PageErrorBoundary } from './PageErrorBoundary';
import type { ScoreSong } from './ScoreView';
import { uploadMelody as uploadAudio } from './singMelody';
import { failureText } from '../services/request';

const MidiPianoRoll = lazy(retryOnce(() => import('./MidiPianoRoll').then(m => ({ default: m.MidiPianoRoll }))));

/** What is written: a stem, or the audio as it is (a voice or an instrument alone). */
type Part = 'vocals' | 'bass' | 'whole';
type Step = 'tempo' | 'separate';

interface ScoreToolProps {
  token: string | null;
  songs: Song[];
  tracks: UploadTrackLike[];
  /** An audio was imported, or its analysis kept: the list of imports has changed. */
  onImported: () => void;
}

// The server never lets go of stems used in the last half hour; after that it is asked again (at once, when it still has them).
const STEMS_KEPT_MS = 25 * 60 * 1000;
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const ScoreTool: React.FC<ScoreToolProps> = ({ token, songs, tracks, onImported }) => {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [imported, setImported] = useState<UploadTrackLike | null>(null); // shown at once, before the list is read again
  const [part, setPart] = useState<Part>('vocals');
  const [step, setStep] = useState<Step | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isOver, setIsOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ audioUrl: string; stemName: string; song: ScoreSong; sung: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stemsRef = useRef(new Map<string, { stems: Record<string, string>; at: number }>());
  const measuredRef = useRef(new Map<string, ScoreSong>());

  const all = useMemo(() => {
    const imports = imported && !tracks.some(x => x.id === imported.id) ? [imported, ...tracks] : tracks;
    return [
      ...imports.map(x => ({ song: uploadToSong(x), isImport: true })),
      ...songs.filter(s => s.audioUrl && !s.isGenerating).map(song => ({ song, isImport: false })),
    ];
  }, [songs, tracks, imported]);
  const shown = useMemo(() => all.filter(({ song }) => plain(song.title || '').includes(plain(query.trim()))), [all, query]);
  const chosen = all.find(({ song }) => song.id === chosenId)?.song ?? null;
  const isBusy = step !== null || isUploading;

  const importFile = async (file: File | undefined) => {
    if (!file || isBusy) return;
    if (!token) { setError(t('signInToUpload')); return; }
    setError(null);
    setIsUploading(true);
    try {
      const track = await uploadAudio(file, token);
      setImported(track);
      setChosenId(uploadToSong(track).id);
      setQuery('');
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsUploading(false);
    }
  };

  /** The song with its tempo: measured in the audio when it has none. Without an answer (card busy, no model), it goes on without. */
  const withTempo = async (song: Song): Promise<ScoreSong> => {
    const known = measuredRef.current.get(song.id);
    if (known) return known;
    const { id, title, bpm, keyScale, timeSignature, audioUrl, lyrics } = song;
    if ((bpm && bpm > 0) || !token) return { id, title, bpm, keyScale, timeSignature, audioUrl, lyrics };
    setStep('tempo');
    try {
      const { analysis, saved } = await analyzeAudio(song.audioUrl!, token);
      if (saved) onImported();
      const measured = {
        id, title, audioUrl, lyrics, bpm: analysis.bpm ?? undefined, keyScale: keyScale || analysis.keyScale || undefined,
        timeSignature: timeSignature || timeSignatureValue(analysis.timeSignature) || undefined,
      };
      if (measured.bpm) measuredRef.current.set(id, measured);
      return measured;
    } catch (err) {
      console.warn('[Score] no tempo measured:', err);
      return { id, title, keyScale, timeSignature, audioUrl, lyrics };
    }
  };

  const start = async () => {
    if (!chosen?.audioUrl || isBusy) return;
    setError(null);
    try {
      const song = await withTempo(chosen);
      if (part === 'whole') {
        setOpened({ audioUrl: chosen.audioUrl, stemName: t('scoreToolWholeName'), song, sung: true });
        return;
      }
      const count = part === 'vocals' ? 'voice' : 4;
      const keptAs = `${chosen.id}:${count}`;
      let kept = stemsRef.current.get(keptAs);
      if (!kept || Date.now() - kept.at > STEMS_KEPT_MS) {
        setStep('separate');
        const { stems } = await separateStems(chosen.audioUrl, count);
        kept = { stems: stems ?? {}, at: Date.now() };
        stemsRef.current.set(keptAs, kept);
      }
      const audioUrl = kept.stems[part];
      if (!audioUrl) throw new Error(t('stemsSeparationFailed'));
      setOpened({ audioUrl, stemName: stemLabel(part, t), song, sung: part === 'vocals' });
    } catch (err) {
      setError(failureText(err, t, t('stemsSeparationFailed')));
    } finally {
      setStep(null);
    }
  };

  const parts: { id: Part; label: string; hint: string }[] = [
    { id: 'vocals', label: stemLabel('vocals', t), hint: t('scoreToolVocalsHint') },
    { id: 'bass', label: stemLabel('bass', t), hint: t('scoreToolBassHint') },
    { id: 'whole', label: t('scoreToolWhole'), hint: t('scoreToolWholeHint') },
  ];
  const card = 'bg-white dark:bg-white/[0.02] border border-zinc-200 dark:border-white/5 rounded-xl p-3';
  const heading = 'text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-2';

  return (
    <div className="space-y-3" data-testid="score-tool">
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('scoreToolDescription')}</p>

      {/* The song on the left, what is written and the button on the right, down to the foot of the list (one under the other on a narrow page). */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <section
          className={`${card} min-w-0 ${isOver ? 'ring-2 ring-pink-500' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setIsOver(true); }}
          onDragLeave={() => setIsOver(false)}
          onDrop={(e) => { e.preventDefault(); setIsOver(false); void importFile(e.dataTransfer.files[0]); }}
        >
          <h3 className={heading}>{t('scoreToolChoose')}</h3>
          <div className="flex gap-2 mb-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('scoreToolSearch')}
              aria-label={t('scoreToolSearch')}
              className="flex-1 min-w-0 bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200 focus:outline-none focus:border-pink-500/50"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={isBusy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-white/5 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-white/10 disabled:opacity-50 transition-colors"
            >
              {isUploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {isUploading ? t('uploadingAudio') : t('uploadAudio')}
            </button>
            <input ref={fileRef} type="file" accept=".mp3,.wav,.flac,.m4a,.ogg,.opus,audio/*" className="hidden"
              onChange={(e) => { const file = e.target.files?.[0]; void importFile(file); e.target.value = ''; }} />
          </div>
          <div className="max-h-64 overflow-y-auto space-y-0.5">
            {shown.length === 0 && <p className="py-6 text-center text-xs text-zinc-500">{all.length === 0 ? t('scoreToolEmpty') : t('scoreToolNoMatch')}</p>}
            {shown.map(({ song, isImport }) => {
              const on = song.id === chosenId;
              return (
                <button
                  key={song.id}
                  type="button"
                  aria-pressed={on}
                  disabled={isBusy}
                  onClick={() => { setChosenId(song.id); setError(null); }}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-xs transition-colors ${on ? 'bg-pink-500/15 text-pink-600 dark:text-pink-400' : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-white/5'}`}
                >
                  {on ? <Check size={14} className="flex-shrink-0" /> : <Music2 size={14} className="flex-shrink-0 text-zinc-600 dark:text-zinc-400" />}
                  <span className="truncate flex-1">{song.title || t('untitled')}</span>
                  {isImport && <span className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-200 dark:bg-white/10 text-zinc-600 dark:text-zinc-400">{t('stepUpload')}</span>}
                  <span className="tabular-nums text-zinc-500">{song.duration}</span>
                </button>
              );
            })}
          </div>
        </section>

        <div className="min-w-0 flex flex-col gap-3">
          <section className={`${card} flex-1 flex flex-col`}>
            <h3 className={heading}>{t('scoreToolPart')}</h3>
            <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2">
              {parts.map(p => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={part === p.id}
                  disabled={isBusy}
                  onClick={() => setPart(p.id)}
                  className={`px-3 py-2 rounded-lg text-left border transition-colors ${part === p.id ? 'bg-pink-500/15 border-pink-500/40 text-pink-600 dark:text-pink-400' : 'border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-white/20'}`}
                >
                  <span className="block text-xs font-semibold">{p.label}</span>
                  <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">{p.hint}</span>
                </button>
              ))}
            </div>
          </section>

          <button
            type="button"
            onClick={() => void start()}
            disabled={!chosen || isBusy}
            className="w-full py-2.5 rounded-lg text-sm font-semibold bg-gradient-to-r from-pink-500 to-purple-600 text-white hover:from-pink-600 hover:to-purple-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-all"
          >
            {step ? <Loader2 size={16} className="animate-spin" /> : <FileMusic size={16} />}
            {step === 'tempo' ? t('scoreToolTempo') : step === 'separate' ? t('stemsSeparating') : t('scoreToolStart')}
          </button>
        </div>
      </div>

      {step && <p className="text-[11px] text-zinc-500 dark:text-zinc-400 text-center">{t('scoreToolStay')}</p>}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{error}</p>}

      {opened && (
        <PageErrorBoundary resetKey={opened.audioUrl} titleKey="pianoRollLoadFailedTitle" bodyKey="pianoRollLoadFailedBody">
          <Suspense fallback={null}>
            <MidiPianoRoll {...opened} openScore onClose={() => setOpened(null)} />
          </Suspense>
        </PageErrorBoundary>
      )}
    </div>
  );
};
