import React from 'react';
import { Loader2 } from 'lucide-react';

export type CreateView = 'simple' | 'custom';

export const CREATE_VIEW_KEY = 'ace-createView';

/** Remembered view; 'custom' (the full panel) when nothing valid is stored. */
export function readCreateView(): CreateView {
  try {
    return localStorage.getItem(CREATE_VIEW_KEY) === 'simple' ? 'simple' : 'custom';
  } catch {
    return 'custom';
  }
}

export function saveCreateView(view: CreateView): void {
  try { localStorage.setItem(CREATE_VIEW_KEY, view); } catch { /* storage unavailable: the choice just isn't remembered */ }
}

/**
 * True when Create must stay greyed. Custom view: the engine would get nothing
 * to work from (it answers 400): no description, style, lyrics or audio.
 * Simple view: the description IS the input, so an empty one blocks even if
 * hidden fields (style, lyrics, audio) are filled: a generation must never
 * start from things the user cannot see.
 */
export function hasNothingToSend(f: { description: string; style: string; lyrics: string; referenceAudioUrl: string; sourceAudioUrl: string }, view: CreateView = 'custom'): boolean {
  if (view === 'simple') return !f.description.trim();
  return !f.description.trim() && !f.style.trim() && !f.lyrics.trim() && !f.referenceAudioUrl.trim() && !f.sourceAudioUrl.trim();
}

/** What the Simple view hides but still sends: it is shown, never silent. The style, lyrics and title are not in it:
 *  the Simple view leaves them out and works from the description (see `sentStyle` in CreatePanel). */
export interface HiddenInUse {
  audio: boolean;
}

interface Props {
  view: CreateView;
  onChange: (view: CreateView) => void;
  hidden: HiddenInUse;
  instrumental: boolean;
  onInstrumentalChange: (value: boolean) => void;
  /** A model download or load under way (from the model menu), shown on the switch's row; null when nothing is. */
  status: string | null;
  t: (key: any) => string;
  tf: (key: string, fallback: string) => string;
}

/**
 * Simple / Custom switch of the Create panel. Both views edit the same state and build the request the same way
 * (the two old modes built diverging payloads, which caused several bugs). Simple hides fields, and leaves out the
 * style, lyrics and title it hides: it works from the description, which the pre-flight develops. The hidden audio
 * stays in use, and says so.
 */
export const CreateModeSwitch: React.FC<Props> = ({ view, onChange, hidden, instrumental, onInstrumentalChange, status, t, tf }) => {
  const used = [
    hidden.audio && tf('createHiddenAudio', 'audio'),
  ].filter(Boolean) as string[];
  const btn = (v: CreateView, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === v}
      data-testid={`create-view-${v}`}
      onClick={() => onChange(v)}
      className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${view === v ? 'bg-pink-500 text-white' : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-white/10'}`}
    >
      {label}
    </button>
  );
  return (
    <div className="space-y-4">
      {/* The switch keeps a fixed width, so a download or load under way fits beside it instead of covering it. */}
      <div className="flex items-center gap-2">
        <div role="tablist" className="flex w-56 shrink-0 gap-1 p-1 rounded-[14px] bg-zinc-100 dark:bg-white/5">
          {btn('simple', t('simple'))}
          {btn('custom', t('custom'))}
        </div>
        {status && (
          <p
            role="status"
            data-testid="model-switch-status"
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-zinc-200 px-2 py-1 text-[11px] leading-tight text-zinc-600 dark:border-white/10 dark:text-zinc-300"
          >
            <Loader2 size={12} className="shrink-0 animate-spin text-pink-500" aria-hidden="true" />
            <span className="min-w-0 break-words">{status}</span>
          </p>
        )}
      </div>
      {view === 'simple' && (
        <div className="space-y-1.5">
          {/* Same box as the record button of Custom (px-2.5 py-1, 1 px border, 16 px below the tabs): the option sits on
              its axis and the sticky header ends at the same height in both modes. */}
          <label className="flex w-fit items-center gap-1.5 px-2.5 py-1 border border-transparent text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
            <input type="checkbox" data-testid="create-simple-instrumental" checked={instrumental} onChange={(e) => onInstrumentalChange(e.target.checked)} />
            {t('instrumental')}
          </label>
          {used.length > 0 && (
            <p data-testid="create-simple-hidden" className="text-[10px] text-amber-600 dark:text-amber-400">
              {tf('createHiddenInUse', 'Masqué mais utilisé à la génération :')} {used.join(', ')}. {tf('createHiddenSeeIn', 'Passe en Personnalisé pour le voir ou le vider.')}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
