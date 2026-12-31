// Thinking and ADG are switched off while a LoRA is loaded, and come back when it goes.
//
// They used to stay off: with the same seed and the same settings on screen but these two, the song made after the LoRA was not
// the one made before it.
import { useCallback, useEffect, useRef } from 'react';

interface Props {
  /** Null until it is known, the saved settings read included: they would undo what is put back here. */
  loraLoaded: boolean | null;
  thinking: boolean;
  useAdg: boolean;
  setThinking: (value: boolean) => void;
  setUseAdg: (value: boolean) => void;
}

interface SwitchedOff { thinking: boolean; useAdg: boolean }

/** What the LoRA switched off, kept in the browser: the LoRA outlives the panel (a change of tab) and the page (reloaded). */
const KEY = 'ace-off-with-lora';
let inMemory: SwitchedOff | null = null; // where the browser refuses its storage
const switchedOff = {
  get(): SwitchedOff | null {
    try {
      const { thinking, useAdg } = JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {};
      return typeof thinking === 'boolean' && typeof useAdg === 'boolean' ? { thinking, useAdg } : null;
    } catch {
      return inMemory;
    }
  },
  set(value: SwitchedOff | null) {
    inMemory = value;
    try {
      if (value) localStorage.setItem(KEY, JSON.stringify(value));
      else localStorage.removeItem(KEY);
    } catch { /* kept in memory */ }
  },
};

/** Returns what to call when a model brings its own settings: ADG is for the models that are not a Turbo. */
export function useOffWithLora({ loraLoaded, thinking, useAdg, setThinking, setUseAdg }: Props): (isTurbo: boolean) => void {
  const nowRef = useRef({ thinking, useAdg });
  nowRef.current = { thinking, useAdg };
  useEffect(() => {
    if (loraLoaded === null) return;
    const before = switchedOff.get();
    if (loraLoaded) {
      const now = nowRef.current;
      switchedOff.set({ thinking: now.thinking || (before?.thinking ?? false), useAdg: now.useAdg });
      setThinking(false);
      setUseAdg(false);
    } else if (before) {
      if (before.thinking) setThinking(true);
      if (before.useAdg) setUseAdg(true);
      switchedOff.set(null);
    }
  }, [loraLoaded, setThinking, setUseAdg]);

  return useCallback((isTurbo: boolean) => {
    const before = switchedOff.get();
    if (before) switchedOff.set({ ...before, useAdg: !isTurbo });
  }, []);
}
