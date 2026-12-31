// The generation settings of the Create tab in one state object (see utils/generationSettings.ts for the table).
//
// Each setting keeps a setter of its own, named as before (setBpm, setDcwMode…), with the same contract as a
// useState setter: a value or an updater. So the components and effects that set one setting did not change;
// what changed is that the settings are one object, restored by one update (apply) instead of forty calls.
import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { DEFAULT_GENERATION_SETTINGS, type GenerationSettings } from '../utils/generationSettings';

export type GenerationSettingSetters = {
  [K in keyof GenerationSettings as `set${Capitalize<K & string>}`]: Dispatch<SetStateAction<GenerationSettings[K]>>;
};

const KEYS = Object.keys(DEFAULT_GENERATION_SETTINGS) as (keyof GenerationSettings)[];
const setterName = (key: string) => `set${key[0].toUpperCase()}${key.slice(1)}`;

/** `start`: what a new install starts with instead of the defaults. */
export function useGenerationSettings(start: Partial<GenerationSettings> = {}) {
  const [settings, setSettings] = useState<GenerationSettings>(() => ({ ...DEFAULT_GENERATION_SETTINGS, ...start }));

  // The settings given by hand, by a song or by a file: what the server kept, which may arrive later, does not replace them.
  const givenRef = useRef(new Set<keyof GenerationSettings>());
  const isQuietRef = useRef(false);
  /** Runs `change` without its settings counting as given (the defaults of a model, a setting that follows the page). */
  const quietly = useCallback((change: () => void) => {
    const before = isQuietRef.current;
    isQuietRef.current = true;
    try { change(); } finally { isQuietRef.current = before; }
  }, []);

  // Made once: stable like useState's own setters, so effects and children that receive one do not re-run.
  const setters = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const key of KEYS) {
      out[setterName(key)] = (action: SetStateAction<unknown>) => {
        if (!isQuietRef.current) givenRef.current.add(key);
        setSettings((prev) => {
          const next = typeof action === 'function' ? (action as (value: unknown) => unknown)(prev[key]) : action;
          return Object.is(next, prev[key]) ? prev : { ...prev, [key]: next };
        });
      };
    }
    return out as GenerationSettingSetters;
  }, []);

  /** Sets several settings in one update (a reload, a song's settings, a parameters file). */
  const apply = useCallback((values: Partial<GenerationSettings>) => {
    if (!isQuietRef.current) for (const key of Object.keys(values) as (keyof GenerationSettings)[]) givenRef.current.add(key);
    setSettings((prev) => ({ ...prev, ...values }));
  }, []);

  return { settings, setters, apply, quietly, givenRef };
}
