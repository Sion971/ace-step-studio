// The Style field of the Create panel (Custom view): the Enhance switch, undo, saved styles, clear, the AI buttons,
// the dice that draws new quick tags, the textarea and the quick tags (6 drawn from all the styles).
import React, { useState } from 'react';
import { Dices, Sparkles, Trash2, Undo2 } from 'lucide-react';
import { AiFieldButtons, type AiFieldButtonsProps } from './AiFieldButtons';
import { SavedStylesButtons } from './SavedStylesButtons';
import { ALL_STYLES } from '../data/genres';
import { pickRandom } from '../utils/pickRandom';

interface Props {
  style: string;
  onChange: (style: string) => void;
  /** What the generation will use if the field stays empty (see utils/emptyStyle.ts). */
  placeholder: string;
  enhance: boolean;
  onEnhanceChange: (enhance: boolean) => void;
  canUndo: boolean;
  onUndo: () => void;
  token: string | null;
  ai: AiFieldButtonsProps;
  t: (key: any) => string;
}

export const StyleField: React.FC<Props> = ({ style, onChange, placeholder, enhance, onEnhanceChange, canUndo, onUndo, token, ai, t }) => {
  const [musicTags, setMusicTags] = useState<string[]>(() => pickRandom(ALL_STYLES, 6));
  return (
    <div className="bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 overflow-hidden transition-colors group focus-within:border-zinc-400 dark:focus-within:border-white/20">
      <div className="flex items-center justify-between px-3 py-2.5 bg-zinc-50 dark:bg-white/5 border-b border-zinc-100 dark:border-white/5">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide">{t('styleOfMusic')}</span>
            <button
              onClick={() => onEnhanceChange(!enhance)}
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition-all cursor-pointer ${enhance ? 'bg-violet-100 dark:bg-violet-500/20 text-violet-600 dark:text-violet-400' : 'text-zinc-400 dark:text-zinc-500 hover:text-zinc-600 dark:hover:text-zinc-300'}`}
              title={t('enhanceTooltip')}
            >
              <Sparkles size={9} />
              <span>{enhance ? 'ON' : 'OFF'}</span>
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {canUndo && (
            <button
              className="p-1.5 hover:bg-zinc-200 dark:hover:bg-white/10 rounded text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
              title={t('undo')}
              onClick={onUndo}
            >
              <Undo2 size={14} />
            </button>
          )}
          <SavedStylesButtons style={style} token={token} onPick={onChange} />
          <button aria-label={t('btnClear')}
            className="p-1.5 hover:bg-zinc-200 dark:hover:bg-white/10 rounded text-zinc-500 hover:text-black dark:hover:text-white transition-colors"
            onClick={() => onChange('')}
          >
            <Trash2 size={14} />
          </button>
          <AiFieldButtons {...ai} />
          <button
            className="p-1.5 hover:bg-zinc-200 dark:hover:bg-white/10 rounded transition-colors text-zinc-500 hover:text-black dark:hover:text-white"
            title={t('refreshGenres')}
            onClick={() => setMusicTags(pickRandom(ALL_STYLES, 6))}
          >
            <Dices size={14} />
          </button>
        </div>
      </div>
      <textarea
        value={style}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-20 bg-transparent p-3 text-sm text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none resize-none"
      />
      <div className="px-3 pb-3 space-y-3">
        {/* Quick Tags */}
        <div className="flex flex-wrap gap-2">
          {musicTags.map(tag => (
            <button
              key={tag}
              onClick={() => onChange(style ? `${style}, ${tag}` : tag)}
              className="text-[10px] font-medium bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-600 dark:text-zinc-400 hover:text-black dark:hover:text-white px-2.5 py-1 rounded-full transition-colors border border-zinc-200 dark:border-white/5"
            >
              {tag}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
