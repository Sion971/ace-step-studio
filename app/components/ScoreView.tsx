// components/ScoreView.tsx
//
// The piano roll's notes as sheet music, beside the roll: each edit there is drawn here, and the note chosen in one shows in the
// other. abcScore.ts writes them as ABC text; abcjs (MIT, about 500 KB, loaded when it opens) draws it. The song gives the title, tempo, key and meter; what it does not know can be set here. No sound: abcjs
// fetches its instruments from another site, which the page's policy refuses, and the piano roll plays the notes already.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileMusic, Loader2, Printer, X } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import { fillTemplate } from '../utils/fillTemplate';
import { abcKey, abcMeter, fitGrid, guessKey, melodyLine, writeScore } from './abcScore';
import { musicXml } from './musicXml';
import { KEY_SIGNATURES } from './musicalOptions';
import type { RollNote } from './pianoRollModel';
import { unsungNotes, type SungWord } from './scoreLyrics';
import type { TranslationKey } from '../i18n/translations';
import { audioApi } from '../services/audioApi';
import { failureKey, RequestError } from '../services/request';

/** What the score takes from a song. */
export interface ScoreSong { id?: string; title?: string; bpm?: number; keyScale?: string; timeSignature?: string; audioUrl?: string; lyrics?: string }

interface ScoreViewProps {
  notes: RollNote[];
  stemName: string;
  song?: ScoreSong;
  /** The part is sung: the song's words can go under its notes. */
  sung?: boolean;
  token?: string | null;
  /** The note chosen in the piano roll, and what to do when one is clicked here. */
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** The notes of the roll that are on the score: one voice only, the others are left out. */
  onWritten?: (ids: Set<string>) => void;
  /** Removes notes from the roll, in one step. */
  onRemove?: (ids: string[]) => void;
  onClose: () => void;
}

// One name for each key on paper (C# major and Db major are drawn alike).
const KEYS = KEY_SIGNATURES.filter((k, i) => k && KEY_SIGNATURES.findIndex(other => other && abcKey(other) === abcKey(k)) === i);
const MIN_BPM = 30;
const MAX_BPM = 300;
const DEFAULT_BPM = 120;

// The stems of a song share the same beat: the shift found on one serves the others.
const shiftKey = (song?: ScoreSong) => (song?.id ? `scoreShift:${song.id}` : null);
function storedShift(song?: ScoreSong): number {
  const key = shiftKey(song);
  try { return (key && Number(localStorage.getItem(key))) || 0; } catch { return 0; }
}

const WORDS_KEY = 'scoreWords';
const WORDS_ERRORS: Record<string, TranslationKey> = {
  NO_WHISPER: 'scoreWordsNoWhisper', TOO_FEW_WORDS: 'scoreWordsTooFew', training_running: 'scoreWordsTraining', benchmark_running: 'scoreWordsTraining',
};

/** The words of the song with the moment each is sung, once asked for (Whisper takes about half a minute the first time). */
function useSungWords(song: ScoreSong | undefined, token: string | null | undefined, on: boolean) {
  const [found, setFound] = useState<{ audioUrl: string; words?: SungWord[]; error?: TranslationKey } | null>(null);
  const audioUrl = song?.audioUrl; const lyrics = song?.lyrics ?? '';
  const known = found && found.audioUrl === audioUrl ? found : null;
  const isKnown = known !== null;
  useEffect(() => {
    if (!on || !audioUrl || isKnown) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const words = await audioApi.sungWords(audioUrl, lyrics, token, controller.signal);
        if (!controller.signal.aborted) setFound(words ? { audioUrl, words } : { audioUrl, error: 'scoreWordsFailed' });
      } catch (err) {
        if (controller.signal.aborted) return;
        setFound({ audioUrl, error: failureKey(err) ?? WORDS_ERRORS[(err instanceof RequestError && err.code) || ''] ?? 'scoreWordsFailed' });
      }
    };
    void load();
    return () => controller.abort();
  }, [on, audioUrl, lyrics, token, isKnown]);
  return { words: on ? known?.words : undefined, error: on ? known?.error : undefined, isLoading: on && !!audioUrl && !known, retry: () => setFound(null) };
}

/** abcjs sets the words of neighbouring notes against each other: a blank after each keeps them apart (on screen, not in the .abc). */
const airy = (abc: string) => abc.replace(/^w:.*$/gm, line => line.replace(/([^\s_~-])(?=\s|$)/g, '$1~'));

const CHOSEN = 'text-pink-600'; // abcjs draws in the current colour; the printed page does not know this class

/** Prints the drawing alone: from the page itself, the windows around it would cut it after one sheet. */
function printScore(drawing: HTMLElement, title: string) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:-10000px;width:800px;height:1000px;border:0';
  document.body.appendChild(frame);
  const page = frame.contentDocument!;
  page.title = title;
  const style = page.createElement('style');
  // Without "visible", the last staff loses what goes past its box.
  style.textContent = '@page{size:A4;margin:12mm}body{margin:0;background:#fff;color:#000}div,svg{overflow:visible!important}svg{display:block;width:100%;height:auto;break-inside:avoid}';
  page.head.appendChild(style);
  page.body.innerHTML = drawing.innerHTML;
  const view = frame.contentWindow!;
  view.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 0));
  view.focus();
  view.print();
}

export const ScoreView: React.FC<ScoreViewProps> = ({ notes, stemName, song, sung = false, token, selectedId = null, onSelect, onWritten, onRemove, onClose }) => {
  const { t } = useI18n();
  const songBpm = song?.bpm && song.bpm > 0 ? song.bpm : null;
  const [bpmText, setBpmText] = useState(String(songBpm ?? DEFAULT_BPM));
  const [bpm, setBpm] = useState(songBpm ?? DEFAULT_BPM);
  const songKey = KEYS.find(k => song?.keyScale && abcKey(k) === abcKey(song.keyScale) && abcKey(song.keyScale) !== 'C')
    ?? (/^c\s*maj/i.test(song?.keyScale ?? '') ? 'C major' : null);
  // A key the song does not say is guessed from its notes, under the name the list has for it.
  const [guessed] = useState(() => (songKey ? null : KEYS.find(k => abcKey(k) === abcKey(guessKey(melodyLine(notes)) ?? undefined)) ?? 'C major'));
  const [key, setKey] = useState(songKey ?? guessed ?? 'C major');
  const [meter, setMeter] = useState(song?.timeSignature ?? '');
  const [grid, setGrid] = useState<8 | 16>(16);
  const [shift, setShift] = useState(() => storedShift(song));
  const [drawn, setDrawn] = useState(0); // counts the drawings: each one replaces the notes on the sheet
  const [state, setState] = useState<'loading' | 'drawn' | 'failed'>('loading');
  const drawingRef = useRef<HTMLDivElement>(null);
  const clickNoteRef = useRef<(el: Element | undefined) => void>(() => {});
  const [wantsWords, setWantsWords] = useState(() => { try { return localStorage.getItem(WORDS_KEY) === '1'; } catch { return false; } });
  const canHaveWords = sung && !!song?.audioUrl;
  const lyrics = useSungWords(song, token, canHaveWords && wantsWords);

  const line = useMemo(() => melodyLine(notes), [notes]);
  const fitted = useMemo(() => fitGrid(line, bpm), [line, bpm]);
  const title = song?.title ? `${song.title} (${stemName})` : stemName;
  const words = lyrics.words;
  const unsung = useMemo(() => unsungNotes(notes, line, words ?? []), [notes, line, words]);
  const score = useMemo(
    () => writeScore(line, { ...fitted, keyScale: key, timeSignature: meter, title, grid, shiftBeats: shift, words }),
    [line, fitted, key, meter, title, grid, shift, words]);
  const { abc, ids } = score;

  useEffect(() => {
    if (line.length === 0) return;
    let gone = false;
    import('abcjs').then(({ default: abcjs }) => {
      if (gone || !drawingRef.current) return;
      abcjs.renderAbc(drawingRef.current, airy(abc), {
        responsive: 'resize', oneSvgPerLine: true, staffwidth: 900, add_classes: true, format: { vocalfont: 'Arial 11' },
        // abcjs finds the note under the pointer; the colour of the chosen one is ours (see CHOSEN).
        selectionColor: 'currentColor',
        clickListener: (_element, _tune, _classes, analysis) => clickNoteRef.current(analysis.selectableElement),
      });
      setState('drawn');
      setDrawn(n => n + 1);
    }).catch((err: unknown) => {
      console.error('[Score] could not be drawn:', err);
      if (!gone) setState('failed');
    });
    return () => { gone = true; };
  }, [abc, line.length]);

  useEffect(() => { onWritten?.(new Set(ids)); }, [ids, onWritten]);

  // The chosen note, coloured on the sheet and brought into view, unless it was chosen here.
  const clickedRef = useRef<string | null>(null);
  useEffect(() => {
    const written = [...(drawingRef.current?.querySelectorAll('.abcjs-note') ?? [])];
    written.forEach((el, i) => el.classList.toggle(CHOSEN, selectedId !== null && ids[i] === selectedId));
    const first = selectedId === null ? undefined : written[ids.indexOf(selectedId)];
    if (first && clickedRef.current !== selectedId) first.scrollIntoView?.({ block: 'nearest' });
    clickedRef.current = null;
  }, [selectedId, ids, drawn]);
  const clickNote = (el: Element | undefined) => {
    if (!el || !drawingRef.current) return;
    const id = ids[[...drawingRef.current.querySelectorAll('.abcjs-note')].indexOf(el)];
    if (!id) return;
    clickedRef.current = id;
    onSelect?.(id);
  };
  clickNoteRef.current = clickNote;

  const toggleWords = (on: boolean) => {
    setWantsWords(on);
    if (on && lyrics.error) lyrics.retry();
    try { localStorage.setItem(WORDS_KEY, on ? '1' : '0'); } catch { /* private window: kept while it is open */ }
  };

  const typeBpm = (text: string) => {
    setBpmText(text);
    const value = Number(text.replace(',', '.'));
    if (value >= MIN_BPM && value <= MAX_BPM) setBpm(value);
  };
  const changeShift = (value: number) => {
    const next = Math.max(-4, Math.min(4, Math.round(value * 2) / 2)) || 0;
    setShift(next);
    const stored = shiftKey(song);
    try { if (stored) localStorage.setItem(stored, String(next)); } catch { /* private window: kept while it is open */ }
  };
  const download = (text: string, type: string, extension: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/ \)/g, ')').trim()}.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const notices = [
    !songBpm && bpm === DEFAULT_BPM && t('scoreBpmUnknown'),
    line.length > 0 && (songBpm || bpm !== DEFAULT_BPM) && !fitted.sure && line.length >= 24 && t('scoreUnsteady'),
    guessed !== null && key === guessed && t('scoreKeyUnknown'),
    abcMeter(meter).fallback && t('scoreMeterFallback'),
    lyrics.error && t(lyrics.error),
  ].filter(Boolean) as string[];

  const labelClass = 'flex flex-col gap-1 text-[11px] text-zinc-500 dark:text-zinc-400';
  const fieldClass = 'h-8 px-2 rounded-lg text-xs bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-white border border-zinc-200 dark:border-white/10';
  const actionClass = 'flex items-center gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white disabled:opacity-40 transition-colors';

  return (
    <section
      aria-label={fillTemplate(t('scoreTitle'), { name: stemName })}
      className="bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-zinc-200 dark:border-white/10 w-full h-full flex flex-col"
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100 dark:border-white/5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-900 dark:text-white">
          <FileMusic size={18} className="text-pink-500" />
          {fillTemplate(t('scoreTitle'), { name: stemName })}
        </h2>
        <button
          title={t('analysisClose')}
          onClick={onClose}
          className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors"
        >
          <X size={18} />
        </button>
      </div>

      <div className="px-5 py-3 space-y-2 border-b border-zinc-100 dark:border-white/5">
        <div className="flex flex-wrap items-end gap-3">
          <label className={labelClass}>{t('scoreTempo')}
            <input type="number" min={MIN_BPM} max={MAX_BPM} step="any" value={bpmText} onChange={e => typeBpm(e.target.value)} className={`${fieldClass} w-24`} />
          </label>
          <label className={labelClass}>{t('scoreKey')}
            <select value={key} onChange={e => setKey(e.target.value)} className={fieldClass}>
              {KEYS.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
          </label>
          <label className={labelClass}>{t('scoreMeter')}
            <select value={String(abcMeter(meter).num)} onChange={e => setMeter(e.target.value)} className={fieldClass}>
              {['2', '3', '4'].map(n => <option key={n} value={n}>{n}/4</option>)}
            </select>
          </label>
          <label className={labelClass}>{t('scoreGrid')}
            <select value={String(grid)} onChange={e => setGrid(e.target.value === '8' ? 8 : 16)} className={fieldClass}>
              <option value="16">{t('scoreGrid16')}</option>
              <option value="8">{t('scoreGrid8')}</option>
            </select>
          </label>
          <label className={labelClass} title={t('scoreShiftHint')}>{t('scoreShift')}
            <input type="number" min={-4} max={4} step={0.5} value={shift} onChange={e => changeShift(Number(e.target.value))} className={`${fieldClass} w-20`} />
          </label>
          {canHaveWords && (
            <label className="flex items-center gap-1.5 h-8 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer" title={t('scoreWordsHint')}>
              <input type="checkbox" checked={wantsWords} onChange={e => toggleWords(e.target.checked)} className="accent-pink-500" />
              {t('scoreWords')}
            </label>
          )}
          <div className="flex-1" />
          <button onClick={() => drawingRef.current && printScore(drawingRef.current, title)} disabled={state !== 'drawn' || line.length === 0} className={`${actionClass} h-8`}>
            <Printer size={13} />{t('scorePrint')}
          </button>
          <button onClick={() => download(musicXml(score, { title: song?.title ?? stemName, part: stemName }), 'application/vnd.recordare.musicxml+xml', 'musicxml')} disabled={line.length === 0} title={t('scoreDownloadXmlHint')} className={`${actionClass} h-8`}>
            <Download size={13} />{t('scoreDownloadXml')}
          </button>
          <button onClick={() => download(abc, 'text/vnd.abc', 'abc')} disabled={line.length === 0} className={`${actionClass} h-8`}>
            <Download size={13} />{t('scoreDownload')}
          </button>
        </div>
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('scoreShiftHint')} {t('scoreOneVoice')}</p>
        {lyrics.isLoading && (
          <p role="status" className="flex items-center gap-1.5 text-[11px] text-zinc-600 dark:text-zinc-300">
            <Loader2 size={12} className="animate-spin" />{t('scoreWordsLoading')}
          </p>
        )}
        {words && <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('scoreWordsGuess')}</p>}
        {onRemove && unsung.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-600 dark:text-zinc-300">
            {fillTemplate(t('scoreUnsung'), { count: unsung.length })}
            <button
              title={t('scoreUnsungHint')}
              onClick={() => onRemove(unsung.map(n => n.id))}
              className="px-2.5 py-1 rounded-lg font-medium border border-pink-500/40 text-pink-600 dark:text-pink-400 hover:bg-pink-500/10 transition-colors"
            >
              {t('scoreUnsungRemove')}
            </button>
          </p>
        )}
        {notices.map(text => <p key={text} className="text-[11px] text-amber-700 dark:text-amber-400">{text}</p>)}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-5">
        {line.length === 0 && <p className="py-12 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('melodyNoNotes')}</p>}
        {line.length > 0 && state === 'loading' && (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-zinc-500 dark:text-zinc-400">
            <Loader2 size={16} className="animate-spin" />{t('scoreLoading')}
          </div>
        )}
        {state === 'failed' && <p role="alert" className="py-12 text-center text-sm text-red-600 dark:text-red-400">{t('scoreLoadFailed')}</p>}
        {/* Always black on white: this is the sheet that will be printed. abcjs fills it, React leaves its inside alone. */}
        <div ref={drawingRef} data-testid="score" className={state === 'drawn' && line.length > 0 ? 'bg-white text-black rounded-lg p-4 [&_.abcjs-note]:cursor-pointer' : 'hidden'} />
      </div>
    </section>
  );
};
