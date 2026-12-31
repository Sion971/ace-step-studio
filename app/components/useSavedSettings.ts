// The settings of the Create tab, read from the server when the tab opens and saved a second after each change.
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { loadSettings, saveSettings, saveSettingsNow } from '../services/savedSettings';
import { settingsForServer, settingsFromServer, type GenerationSettings, type SettingValues } from '../utils/generationSettings';
import { withoutModelSettings } from '../utils/modelSettings';

interface Props {
  token: string | null | undefined;
  /** The language of the page: the vocals follow it until another one is chosen. */
  language: string;
  selectedModel: string;
  settings: GenerationSettings;
  /** The settings given since the tab opened (by hand, by a song, by a file). */
  givenRef: MutableRefObject<Set<keyof GenerationSettings>>;
  apply: (values: Partial<SettingValues>) => void;
}

/** Between two tries at a read that fails. */
const RETRY_MS = [2000, 5000, 15_000];
const SAVE_DELAY_MS = 1000;

/** True once the saved settings are there, or once a first read failed (it goes on being tried). */
export function useSavedSettings({ token, language, selectedModel, settings, givenRef, apply }: Props): boolean {
  const [isRead, setIsRead] = useState(!token);
  /** What the server holds, as far as this tab knows; null until it could be read. */
  const knownRef = useRef<Record<string, unknown> | null>(null);
  const currentRef = useRef({ values: {} as Record<string, unknown>, language, selectedModel, apply });
  // `pageLanguage` tells whether the vocal language saved is one the user chose, or that of the page.
  currentRef.current = { values: { ...settingsForServer(settings), pageLanguage: language }, language, selectedModel, apply };

  /** Sends what differs from the server. While it could not be read, only what was given here: the rest would be mere defaults. */
  const sendChanges = useCallback((to: string, isLeaving = false) => {
    const { values } = currentRef.current;
    const known = knownRef.current;
    const given = givenRef.current as Set<string>;
    const isChanged = (key: string) => (known ? !Object.is(known[key], values[key]) : given.has(key === 'pageLanguage' ? 'vocalLanguage' : key));
    const changed = Object.fromEntries(Object.entries(values).filter(([key]) => isChanged(key)));
    if (known) knownRef.current = { ...known, ...changed };
    // Leaving: also what was sent and not confirmed.
    if (isLeaving) saveSettingsNow(changed, to);
    else if (Object.keys(changed).length > 0) void saveSettings(changed, to);
  }, [givenRef]);

  useEffect(() => {
    if (!token) return;
    let isClosed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = async (attempt: number) => {
      try {
        const saved = await loadSettings(token);
        if (isClosed) return;
        const now = currentRef.current;
        // Shift, DCW (and on a Turbo the sampler) come from the model, not from the last session: see withoutModelSettings.
        const values = settingsFromServer(withoutModelSettings(saved, now.selectedModel));
        if (saved.pageLanguage && saved.vocalLanguage === saved.pageLanguage) values.vocalLanguage = now.language;
        for (const key of givenRef.current) delete values[key];
        knownRef.current = saved;
        now.apply(values);
        // At once, not at the next render: a save due in between would send the values from before.
        now.values = { ...now.values, ...values };
      } catch {
        if (isClosed) return;
        retry = setTimeout(() => void read(attempt + 1), RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]);
      }
      setIsRead(true);
    };
    void read(0);
    return () => {
      isClosed = true;
      clearTimeout(retry);
      // The tab closes: what changed in the last second goes now, and the next opening waits for it (loadSettings).
      sendChanges(token);
      knownRef.current = null;
    };
  }, [token, givenRef, sendChanges]);

  // The page is reloaded or closed: nothing is unmounted then.
  useEffect(() => {
    if (!token) return;
    const onLeave = () => sendChanges(token, true);
    window.addEventListener('pagehide', onLeave);
    return () => window.removeEventListener('pagehide', onLeave);
  }, [token, sendChanges]);

  // The JSON text is the dependency: the object is new at each render.
  const valuesJson = JSON.stringify(currentRef.current.values);
  useEffect(() => {
    if (!token || !isRead) return;
    const timer = setTimeout(() => sendChanges(token), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [token, isRead, valuesJson, sendChanges]);

  return isRead || !token;
}
