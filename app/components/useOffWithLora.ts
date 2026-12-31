// Thinking and ADG are switched off while a LoRA is loaded, and come back when it goes.
//
// They used to stay off: with the same seed and the same settings on screen but these two, the song made after the LoRA was not
// the one made before it.
import { useCallback, useEffect, useRef } from 'react';

interface Props {
  loraLoaded: boolean;
  thinking: boolean;
  useAdg: boolean;
  setThinking: (value: boolean) => void;
  setUseAdg: (value: boolean) => void;
}

/** What the LoRA switched off. Not in the panel: it goes away with a change of tab, the LoRA stays. */
let before: { thinking: boolean; useAdg: boolean } | null = null;

/** Returns what to call when a model brings its own settings: ADG is for the models that are not a Turbo. */
export function useOffWithLora({ loraLoaded, thinking, useAdg, setThinking, setUseAdg }: Props): (isTurbo: boolean) => void {
  const wasLoadedRef = useRef(false);
  const nowRef = useRef({ thinking, useAdg });
  nowRef.current = { thinking, useAdg };
  useEffect(() => {
    if (loraLoaded) {
      const now = nowRef.current;
      before = { thinking: now.thinking || (before?.thinking ?? false), useAdg: now.useAdg };
      setThinking(false);
      setUseAdg(false);
    } else if (wasLoadedRef.current && before) {
      if (before.thinking) setThinking(true);
      if (before.useAdg) setUseAdg(true);
      before = null;
    }
    wasLoadedRef.current = loraLoaded;
  }, [loraLoaded, setThinking, setUseAdg]);

  return useCallback((isTurbo: boolean) => { if (before) before.useAdg = !isTurbo; }, []);
}
