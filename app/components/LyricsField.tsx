// The Lyrics field of the Create panel (Custom view): the instrumental switch, undo, clear, the AI buttons, and the
// textarea with its resize handle (its height is kept in localStorage).
import React, { useEffect, useRef, useState } from 'react';
import { Trash2, Undo2 } from 'lucide-react';
import { AiFieldButtons, type AiFieldButtonsProps } from './AiFieldButtons';

const HEIGHT_KEY = 'acestep_lyrics_height';

interface Props {
  lyrics: string;
  onChange: (lyrics: string) => void;
  instrumental: boolean;
  onInstrumentalChange: (instrumental: boolean) => void;
  canUndo: boolean;
  onUndo: () => void;
  ai: AiFieldButtonsProps;
  t: (key: any) => string;
}

export const LyricsField: React.FC<Props> = ({ lyrics, onChange, instrumental, onInstrumentalChange, canUndo, onUndo, ai, t }) => {
  const [lyricsHeight, setLyricsHeight] = useState(() => {
    const saved = localStorage.getItem(HEIGHT_KEY);
    return saved ? parseInt(saved, 10) : 144; // Default h-36 is 144px (9rem * 16)
  });
  const [isResizing, setIsResizing] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // Mirrors lyricsHeight so the mouseup handler (whose effect only depends on [isResizing]) reads the live value
  // instead of the one captured when the drag started.
  const lyricsHeightRef = useRef(lyricsHeight);

  useEffect(() => {
    // New height = mouse position minus the top of the field (we drag its bottom edge), between 96 and 600 px.
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing || !containerRef.current) return;
      const newHeight = e.clientY - containerRef.current.getBoundingClientRect().top;
      if (newHeight > 96 && newHeight < 600) {
        lyricsHeightRef.current = newHeight;
        setLyricsHeight(newHeight);
      }
    };
    const handleMouseUp = () => {
      setIsResizing(false);
      document.body.style.cursor = 'default';
      document.body.style.userSelect = 'auto';
      localStorage.setItem(HEIGHT_KEY, String(lyricsHeightRef.current));
    };
    if (isResizing) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'ns-resize';
      document.body.style.userSelect = 'none'; // no text selection while dragging
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'default';
      document.body.style.userSelect = 'auto';
    };
  }, [isResizing]);

  const startResizing = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  };

  return (
    <div
      ref={containerRef}
      className="bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 overflow-hidden transition-colors group focus-within:border-zinc-400 dark:focus-within:border-white/20 relative flex flex-col"
      style={{ height: 'auto' }}
    >
      <div className="flex items-center justify-between px-3 py-2.5 bg-zinc-50 dark:bg-white/5 border-b border-zinc-100 dark:border-white/5 flex-shrink-0">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide" title={t('leaveLyricsEmpty')}>{t('lyrics')}</span>
          <button
            onClick={() => onInstrumentalChange(!instrumental)}
            className={`relative w-8 h-[18px] rounded-full transition-colors flex-shrink-0 ${instrumental ? 'bg-zinc-600 dark:bg-zinc-600' : 'bg-zinc-400 dark:bg-zinc-500'}`}
            title={instrumental ? t('instrumental') : t('vocal')}
          >
            <span className={`absolute top-[3px] w-3 h-3 rounded-full bg-white shadow-sm transition-transform ${instrumental ? 'left-[3px]' : 'left-[17px]'}`} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          {canUndo && (
            <button
              className="p-1.5 hover:bg-zinc-200 dark:hover:bg-white/10 rounded text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
              title={t('undo')}
              onClick={onUndo}
            >
              <Undo2 size={14} />
            </button>
          )}
          <button aria-label={t('btnClear')}
            className="p-1.5 hover:bg-zinc-200 dark:hover:bg-white/10 rounded text-zinc-500 hover:text-black dark:hover:text-white transition-colors"
            onClick={() => onChange('')}
          >
            <Trash2 size={14} />
          </button>
          <AiFieldButtons {...ai} />
        </div>
      </div>
      {!instrumental && (
        <>
          <textarea
            value={lyrics}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t('lyricsPlaceholder')}
            className="w-full bg-transparent p-3 text-sm text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none resize-none font-mono leading-relaxed"
            style={{ height: `${lyricsHeight}px` }}
          />
          {/* Resize Handle */}
          <div
            onMouseDown={startResizing}
            className="h-3 w-full cursor-ns-resize flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors absolute bottom-0 left-0 z-10"
          >
            <div className="w-8 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700"></div>
          </div>
        </>
      )}
    </div>
  );
};
