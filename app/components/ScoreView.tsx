// components/ScoreView.tsx
//
// The piano roll's notes as sheet music. abcScore.ts writes them as ABC text; abcjs (MIT, about 500 KB, loaded when this window
// opens) draws it. The song gives the title, tempo, key and meter; what it does not know can be set here. No sound: abcjs
// fetches its instruments from another site, which the page's policy refuses, and the piano roll plays the notes already.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileMusic, Loader2, Printer, X } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import { fillTemplate } from '../utils/fillTemplate';
import { abcKey, abcMeter, fitGrid, guessKey, melodyLine, notesToAbc } from './abcScore';
import { KEY_SIGNATURES } from './musicalOptions';
import type { RollNote } from './pianoRollModel';

/** What the score takes from a song. */
export interface ScoreSong { id?: string; title?: string; bpm?: number; keyScale?: string; timeSignature?: string }

interface ScoreViewProps {
  notes: RollNote[];
  stemName: string;
  song?: ScoreSong;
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

export const ScoreView: React.FC<ScoreViewProps> = ({ notes, stemName, song, onClose }) => {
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
  const [state, setState] = useState<'loading' | 'drawn' | 'failed'>('loading');
  const drawingRef = useRef<HTMLDivElement>(null);

  const line = useMemo(() => melodyLine(notes), [notes]);
  const fitted = useMemo(() => fitGrid(line, bpm), [line, bpm]);
  const title = song?.title ? `${song.title} (${stemName})` : stemName;
  const abc = useMemo(
    () => notesToAbc(line, { ...fitted, keyScale: key, timeSignature: meter, title, grid, shiftBeats: shift }),
    [line, fitted, key, meter, title, grid, shift]);

  useEffect(() => {
    if (line.length === 0) return;
    let gone = false;
    import('abcjs').then(({ default: abcjs }) => {
      if (gone || !drawingRef.current) return;
      abcjs.renderAbc(drawingRef.current, abc, { responsive: 'resize', oneSvgPerLine: true, staffwidth: 900 });
      setState('drawn');
    }).catch((err: unknown) => {
      console.error('[Score] could not be drawn:', err);
      if (!gone) setState('failed');
    });
    return () => { gone = true; };
  }, [abc, line.length]);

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
  const download = () => {
    const url = URL.createObjectURL(new Blob([abc], { type: 'text/vnd.abc' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/ \)/g, ')').trim()}.abc`;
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
  ].filter(Boolean) as string[];

  const labelClass = 'flex flex-col gap-1 text-[11px] text-zinc-500 dark:text-zinc-400';
  const fieldClass = 'h-8 px-2 rounded-lg text-xs bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-white border border-zinc-200 dark:border-white/10';
  const actionClass = 'flex items-center gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white disabled:opacity-40 transition-colors';

  return (
    <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-4 cursor-default" onClick={onClose}>
      <div
        role="dialog"
        aria-label={fillTemplate(t('scoreTitle'), { name: stemName })}
        className="bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-zinc-200 dark:border-white/10 w-full max-w-5xl max-h-full flex flex-col"
        onClick={(e) => e.stopPropagation()}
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
            <div className="flex-1" />
            <button onClick={() => drawingRef.current && printScore(drawingRef.current, title)} disabled={state !== 'drawn' || line.length === 0} className={`${actionClass} h-8`}>
              <Printer size={13} />{t('scorePrint')}
            </button>
            <button onClick={download} disabled={line.length === 0} className={`${actionClass} h-8`}>
              <Download size={13} />{t('scoreDownload')}
            </button>
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('scoreShiftHint')} {t('scoreOneVoice')}</p>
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
          <div ref={drawingRef} data-testid="score" className={state === 'drawn' && line.length > 0 ? 'bg-white text-black rounded-lg p-4' : 'hidden'} />
        </div>
      </div>
    </div>
  );
};
