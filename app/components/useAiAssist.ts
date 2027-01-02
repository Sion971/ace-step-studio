// The AI buttons of the Create panel's style and lyrics fields, out of CreatePanel:
//   - Generate: writes a style or lyrics from the style field's text (OpenRouter, streamed into the field; else the
//     local language model's createSample);
//   - Format: rewrites the style or lyrics already there (OpenRouter, streamed; else the engine's format_input).
// BPM, length, key and time signature they return only fill a field left on auto. The per-button "running" flags
// combine the local calls with the OpenRouter hook's operation, so each button shows its own loader.
import { useEffect, useRef, useState } from 'react';
import type { SongDraft } from '../services/llm/types';
import { useOpenRouterGeneration } from '../services/llm/useOpenRouterGeneration';
import { llmStorage } from '../services/llm/storage';
import { generateApi } from '../services/api';
import { timeSignatureChoice } from '../services/timeSignature';
import type { TranslationKey } from '../i18n/translations';
import { failureText } from '../services/request';
import { cleanText } from '../utils/cleanText';
import type { GenerationSettings } from '../utils/generationSettings';

type Setter<T> = (value: T) => void;

export interface AiAssistOptions {
  useOpenRouter: boolean;
  token: string | null;
  style: string;
  lyrics: string;
  settings: Pick<GenerationSettings, 'bpm' | 'duration' | 'keyScale' | 'timeSignature' | 'vocalLanguage' | 'instrumental'
    | 'thinking' | 'lmTemperature' | 'lmTopK' | 'lmTopP'>;
  setStyle: Setter<string>;
  setLyrics: Setter<string>;
  setBpm: Setter<number>;
  setDuration: Setter<number>;
  setKeyScale: Setter<string>;
  setTimeSignature: Setter<string>;
  setLastOpenRouterModelId: Setter<string | null>;
  t: (key: TranslationKey) => string;
  /** The language of lyrics written from nothing: the one chosen, or on Auto the page's. */
  languageToWrite: string;
}

export function useAiAssist(options: AiAssistOptions) {
  const {
    useOpenRouter, token, style, lyrics, settings, setStyle, setLyrics, setBpm, setDuration,
    setKeyScale, setTimeSignature, setLastOpenRouterModelId, t, languageToWrite,
  } = options;
  const { bpm, duration, keyScale, timeSignature, vocalLanguage, instrumental, thinking, lmTemperature, lmTopK, lmTopP } = settings;
  /** Only where it is on auto. "3/4" and "6/8" are kept as the menu's "3" and "6": it showed "Auto" for them, sent all the same. */
  const fillTimeSignature = (found: unknown, chosen: string) => {
    const value = timeSignatureChoice(found);
    if (value && !chosen) setTimeSignature(value);
  };

  /** What failed, then why. */
  const tellFailure = (what: 'aiWriteFailed' | 'formatFailedInit', err: unknown) => {
    const why = failureText(err, t, '');
    alert(why ? `${t(what)}\n\n${why}` : t(what));
  };

  const [isFormattingStyle, setIsFormattingStyle] = useState(false);
  const [isFormattingLyrics, setIsFormattingLyrics] = useState(false);

  // Generate from scratch (local language model: createSample)
  const [isGeneratingLyrics, setIsGeneratingLyrics] = useState(false);
  const [isGeneratingStyle, setIsGeneratingStyle] = useState(false);

  // OpenRouter generation hook. Uses refs to thread the live activeOp/activePrimary
  // into the onPartial callback (which captures values at first render otherwise).
  const orActiveOpRef = useRef<'generate' | 'format' | null>(null);
  const orActivePrimaryRef = useRef<'lyrics' | 'caption' | null>(null);
  // The streamed values only fill a field left on auto: the callback reads the current settings, not those of the click.
  const settingsRef = useRef(settings); settingsRef.current = settings;

  const orHook = useOpenRouterGeneration({
    onPartial: (partial, openField) => {
      const activeOp = orActiveOpRef.current;
      const activePrimary = orActivePrimaryRef.current;

      // Primary semantic fills
      if (partial.caption && (activeOp === 'format' || activePrimary === 'caption')) {
        setStyle(partial.caption);
      }
      if (partial.lyrics && (
        activePrimary === 'lyrics' ||
        (activeOp === 'format' && activePrimary === 'caption')
      )) {
        setLyrics(partial.lyrics);
      }

      // Live-stream the open string field char-by-char into its textarea
      if (openField?.name === 'lyrics' && activePrimary === 'lyrics') {
        setLyrics(openField.valueSoFar);
      }
      if (openField?.name === 'caption' && activePrimary === 'caption') {
        setStyle(openField.valueSoFar);
      }

      // Aux fields: only-if-empty
      if (partial.bpm && settingsRef.current.bpm === 0) setBpm(partial.bpm);
      if (partial.durationSec && settingsRef.current.duration <= 0) setDuration(partial.durationSec);
      if (partial.keyScale && !settingsRef.current.keyScale) setKeyScale(partial.keyScale);
      fillTimeSignature(partial.timeSignature, settingsRef.current.timeSignature);
    },
    onFinal: (_draft: SongDraft) => {
      setLastOpenRouterModelId(llmStorage.getOpenRouter().model);
    },
  });

  // Keep refs in sync with the hook's published state. onPartial fires *during*
  // a run, so we also set refs eagerly inside the run-dispatch branches below.
  useEffect(() => {
    orActiveOpRef.current = orHook.activeOp;
    orActivePrimaryRef.current = orHook.activePrimary;
  }, [orHook.activeOp, orHook.activePrimary]);

  const handleAiGenerate = async (target: 'style' | 'lyrics') => {
    if (useOpenRouter) {
      if (!style.trim()) return;
      const primary = target === 'style' ? 'caption' : 'lyrics';
      orActiveOpRef.current = 'generate';
      orActivePrimaryRef.current = primary;
      void orHook.runGenerate({
        topic: style,
        primary,
        language: languageToWrite,
        instrumental: target === 'style' ? instrumental : false,
        durationSec: duration > 0 ? duration : undefined,
        bpm: bpm > 0 ? bpm : undefined,
        keyScale: keyScale || undefined,
        timeSignature: timeSignature || undefined,
        thinking,
      });
      return;
    }
    if (!token || !style.trim()) return;
    if (target === 'lyrics') setIsGeneratingLyrics(true);
    else setIsGeneratingStyle(true);
    try {
      const sample = await generateApi.createSample({
        query: style,
        instrumental: target === 'style' ? instrumental : false,
        vocalLanguage: languageToWrite,
        bpm: bpm > 0 ? bpm : undefined,
        duration: duration > 0 ? duration : undefined,
        keyScale: keyScale || undefined,
        timeSignature: timeSignature || undefined,
        lmTemperature,
        lmTopK: lmTopK > 0 ? lmTopK : undefined,
        lmTopP,
      }, token);
      if (target === 'lyrics') {
        if (sample.lyrics) setLyrics(sample.lyrics);
      } else {
        if (sample.caption) setStyle(sample.caption);
      }
      // Only fill from AI if user left it on Auto
      if (sample.bpm && sample.bpm > 0 && bpm === 0) setBpm(sample.bpm);
      if (sample.duration && sample.duration > 0 && duration <= 0) setDuration(sample.duration);
      if (sample.keyScale && !keyScale) setKeyScale(sample.keyScale);
      fillTimeSignature(sample.timeSignature, timeSignature);
    } catch (err) {
      console.error('Generate failed:', err);
      tellFailure('aiWriteFailed', err);
    } finally {
      if (target === 'lyrics') setIsGeneratingLyrics(false);
      else setIsGeneratingStyle(false);
    }
  };

  // Format/enhance existing content via LLM
  const handleFormat = async (target: 'style' | 'lyrics') => {
    if (useOpenRouter) {
      if (target === 'style' && !style.trim()) return;
      if (target === 'lyrics' && !cleanText(lyrics)) return;
      const primary = target === 'style' ? 'caption' : 'lyrics';
      orActiveOpRef.current = 'format';
      orActivePrimaryRef.current = primary;
      void orHook.runFormat({
        caption: style,
        lyrics,
        bpm: bpm > 0 ? bpm : undefined,
        durationSec: duration > 0 ? duration : undefined,
        keyScale: keyScale || undefined,
        timeSignature: timeSignature || undefined,
        language: vocalLanguage || 'en',
        instrumental: target === 'style' ? instrumental : false,
        primary,
        thinking,
      });
      return;
    }
    if (!token) return;
    if (target === 'style' && !style.trim()) return;
    if (target === 'lyrics' && !cleanText(lyrics)) return;
    if (target === 'style') {
      setIsFormattingStyle(true);
    } else {
      setIsFormattingLyrics(true);
    }
    try {
      if (target === 'lyrics') {
        // Enhance existing lyrics via format endpoint
        const result = await generateApi.formatInput({
          caption: style,
          lyrics: lyrics,
          bpm: bpm > 0 ? bpm : undefined,
          duration: duration > 0 ? duration : undefined,
          keyScale: keyScale || undefined,
          timeSignature: timeSignature || undefined,
          temperature: lmTemperature,
          topK: lmTopK > 0 ? lmTopK : undefined,
          topP: lmTopP,
          vocalLanguage: vocalLanguage || undefined,
        }, token);
        if (result.lyrics) setLyrics(result.lyrics);
        if (result.bpm && result.bpm > 0 && bpm === 0) setBpm(result.bpm);
        if (result.duration && result.duration > 0 && duration <= 0) setDuration(result.duration);
        if (result.key_scale && !keyScale) setKeyScale(result.key_scale);
        fillTimeSignature(result.time_signature, timeSignature);
      } else {
        // Format existing content via /format endpoint
        const result = await generateApi.formatInput({
          caption: style,
          lyrics: lyrics,
          bpm: bpm > 0 ? bpm : undefined,
          duration: duration > 0 ? duration : undefined,
          keyScale: keyScale || undefined,
          timeSignature: timeSignature || undefined,
          temperature: lmTemperature,
          topK: lmTopK > 0 ? lmTopK : undefined,
          topP: lmTopP,
          vocalLanguage: vocalLanguage || undefined,
        }, token);

        if (result.caption || result.lyrics || result.bpm || result.duration) {
          if (result.caption) setStyle(result.caption);
          if (result.lyrics) setLyrics(result.lyrics);
          if (result.bpm && result.bpm > 0 && bpm === 0) setBpm(result.bpm);
          if (result.duration && result.duration > 0 && duration <= 0) setDuration(result.duration);
          if (result.key_scale && !keyScale) setKeyScale(result.key_scale);
          fillTimeSignature(result.time_signature, timeSignature);
        } else {
          console.error('Format failed:', result.error || result.status_message);
          alert(result.error || result.status_message || t('formatFailedInit'));
        }
      }
    } catch (err) {
      console.error('Format error:', err);
      tellFailure('formatFailedInit', err);
    } finally {
      if (target === 'style') {
        setIsFormattingStyle(false);
      } else {
        setIsFormattingLyrics(false);
      }
    }
  };

  // One loader per button: the local call in flight, or the OpenRouter operation on that field.
  const isGenLyricsActive = isGeneratingLyrics || (orHook.activeOp === 'generate' && orHook.activePrimary === 'lyrics');
  const isFmtLyricsActive = isFormattingLyrics || (orHook.activeOp === 'format' && orHook.activePrimary === 'lyrics');
  const isGenStyleActive = isGeneratingStyle || (orHook.activeOp === 'generate' && orHook.activePrimary === 'caption');
  const isFmtStyleActive = isFormattingStyle || (orHook.activeOp === 'format' && orHook.activePrimary === 'caption');
  const orRunning = orHook.activeOp !== null;

  return {
    handleAiGenerate, handleFormat, orHook, isGenLyricsActive, isFmtLyricsActive, isGenStyleActive, isFmtStyleActive,
    orRunning,
  };
}
