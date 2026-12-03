// The two AI buttons of a text field of the Create panel (style or lyrics): Generate and Format. With OpenRouter, a
// running one turns into a Stop button; with the local language model it shows a spinner. Only one runs at a time.
import React from 'react';
import { Loader2, Sparkles, Square, Wand2 } from 'lucide-react';

export interface AiFieldButtonsProps {
  useOpenRouter: boolean;
  /** An OpenRouter operation runs, on this field or another. */
  orRunning: boolean;
  generating: boolean;
  formatting: boolean;
  /** Generate starts from the style field's text; Format needs text in this field. */
  canGenerate: boolean;
  canFormat: boolean;
  onGenerate: () => void;
  onFormat: () => void;
  onCancel: () => void;
  generateTitle: string;
  formatTitle: string;
}

export const AiFieldButtons: React.FC<AiFieldButtonsProps> = ({
  useOpenRouter, orRunning, generating, formatting, canGenerate, canFormat, onGenerate, onFormat, onCancel,
  generateTitle, formatTitle,
}) => (
  <>
    <button
      className={`p-1.5 hover:bg-zinc-200 dark:hover:bg-white/10 rounded transition-colors ${generating ? 'text-pink-500' : 'text-zinc-500 hover:text-black dark:hover:text-white'}`}
      title={generateTitle}
      onClick={useOpenRouter && generating ? onCancel : onGenerate}
      disabled={(generating && !useOpenRouter) || formatting || (orRunning && !generating) || !canGenerate}
    >
      {useOpenRouter && generating
        ? <Square size={14} />
        : (generating ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />)}
    </button>
    <button
      className={`p-1.5 hover:bg-zinc-200 dark:hover:bg-white/10 rounded transition-colors ${formatting ? 'text-pink-500' : 'text-zinc-500 hover:text-black dark:hover:text-white'}`}
      title={formatTitle}
      onClick={useOpenRouter && formatting ? onCancel : onFormat}
      disabled={(formatting && !useOpenRouter) || generating || (orRunning && !formatting) || !canFormat}
    >
      {useOpenRouter && formatting
        ? <Square size={14} />
        : (formatting ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />)}
    </button>
  </>
);
