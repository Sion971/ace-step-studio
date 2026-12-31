import { CreateModeSwitch, readCreateView, saveCreateView, type CreateView } from './CreateModeSwitch';
import { AudioAnalysisDialog, AudioLibraryModal, ModalSlot } from './lazyModals';
import { LoraPanel } from './LoraPanel';
import { VocalSettings } from './VocalSettings';
import type { CotDebugTogglesValues } from './CotDebugToggles';
import { useFavoriteStyle } from './SavedStylesButtons';
import { hasNothingToSend } from '../utils/nothingToSend';
import { emptyStyleUse } from '../utils/emptyStyle';
import { VoiceRecorder } from './VoiceRecorder';
import { ModelMenu } from './ModelMenu';
import { getModelDisplayName, isTurboModel, isPureBaseModel, MODEL_INFO } from '../utils/modelNames';
import { withoutModelSettings } from '../utils/modelSettings';
import { settingsForServer, settingsFromFile, settingsFromServer, settingsFromSong, splitModelSettings, type GenerationSettings, type SettingValues } from '../utils/generationSettings';
import { useGenerationSettings } from './useGenerationSettings';
import { getModelPrefs, rememberModelPref } from '../utils/modelPrefs';
import { defaultGuidance, isTrackAudioMode, BASE_GUIDANCE, TRACK_TASK_GUIDANCE } from '../utils/guidanceDefaults';
import React, { useState, useEffect, useRef, useCallback, useSyncExternalStore } from 'react';
import { Sparkles, Sliders, Dices } from 'lucide-react';
import { GenerationParams, Song } from '../types';
import { hasSongInput } from '../shared/generation-params';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import type { TranslationKey } from '../i18n/translations';
import { generateApi, settingsApi } from '../services/api';
import { fillTemplate } from '../utils/fillTemplate';
import { roomForLyrics } from '../utils/lyricsFit';
import { EditableSlider } from './EditableSlider';
import { GenerationStatusPanel } from './GenerationStatusPanel';
import { llmStorage } from '../services/llm/storage';
import type { SongDraft } from '../services/llm/types';
import { aiCoverStorage } from '../services/cover/settings';
import { formatTimeSignature } from '../services/timeSignature';
import { cleanText } from '../utils/cleanText';
import { languageToWrite } from '../services/localDraft';
import { isDurationLockedBySource, type CoverMeta } from './coverPrefill';
import { trackLabel } from './TrackPicker';
import { engineAbsence } from '../services/engineStatus';
import { isTrackTask, needsSource, type AudioModeId } from './audioModes';
import { buildGenerationPayload, songFields, titleWithTrack, type JobSlot, type PayloadState } from './generationPayload';
import { useGenerateClick } from './useGenerateClick';
import { useAiAssist } from './useAiAssist';
import { useLmState } from './useLmState';
import { useEngineModel } from './useEngineModel';
import { LyricsField } from './LyricsField';
import { AudioSlot } from './AudioSlot';
import { AdvancedSettings } from './AdvancedSettings';
import { StyleField } from './StyleField';
import { KEY_SIGNATURES, TIME_SIGNATURES } from './musicalOptions';
import { failureKey } from '../services/request';
import { useAudioSource, EXTEND_OVERLAP } from './useAudioSource';


interface CreatePanelProps {
  onGenerate: (params: GenerationParams) => void | Promise<void>;
  isGenerating: boolean;
  activeJobCount?: number;
  initialData?: { song: Song, timestamp: number } | null;
  /** The song is in the fields: forget it, or coming back to Create would put it there again, over what was typed since. */
  onInitialDataApplied?: () => void;
  createdSongs?: Song[];
  /** The imported audios shown as songs (with their analysis): a cover of one takes its lyrics too. */
  importedSongs?: Song[];
  pendingAudioSelection?: { target: 'reference' | 'source'; url: string; title?: string; mode?: AudioModeId; meta?: CoverMeta } | null;
  onAudioSelectionApplied?: () => void;
  /** Notifie le parent (App.tsx) qu'une nouvelle chanson vient d'etre creee
   *  directement (voir VoiceRecorder — enregistrement au micro, hors
   *  generation IA), pour qu'il puisse rafraichir sa propre liste. */
  onSongCreated?: (song: Song) => void;
  /** Told whenever the list of uploaded audio changes here (upload, delete, length filled in), so that the parent's own copy of the list
   *  (the workspace list, the library) follows at once instead of at the next visit. */
  onReferenceTracksChanged?: (deletedId?: string) => void;
  /** A new import was made in the panel (upload, reversed copy): file it in the workspace open, then list it. */
  onImportCreated?: (trackId: string) => Promise<void> | void;
  /** Returns a promise that resolves when all currently-running generation
   *  jobs have completed. Used to serialize bulk clicks: the next click's
   *  LLM pre-flight + POST happen only after the previous track is fully
   *  done (audio + cover). Resolves immediately when no jobs are active. */
  waitForJobsToDrain?: () => Promise<void>;
  /** Bump the parent's "pending click" counter synchronously the moment the
   *  user clicks Create, so the N/10 badge shows instantly even though
   *  LLM pre-flight + POST will take seconds. */
  incrementPendingClicks?: (n?: number) => void;
  /** Decrement when the click has handed off to a real active job (or
   *  failed) — pairs 1:1 with incrementPendingClicks. */
  decrementPendingClicks?: (n?: number) => void;
  /** Create an instant placeholder song card at click time. Returns the
   *  temp id so the caller can pass it through onGenerate as `_tempId` and
   *  reuse the same card instead of creating a duplicate. */
createTempSongForClick?: (descriptionPreview: string, ditModel?: string) => string;
  updateTempSongForClick?: (tempId: string, patch: Partial<Song>) => void;
  removeTempSongForClick?: (tempId: string) => void;
  /** Register an AbortController for the in-flight OpenRouter pre-flight call
   *  so the parent's cancel-button (single + cancel-all) can abort it. */
  registerPreflightAbort?: (tempId: string, ac: AbortController) => void;
  unregisterPreflightAbort?: (tempId: string) => void;
}

export const CreatePanel: React.FC<CreatePanelProps> = ({
  onGenerate,
  isGenerating,
  activeJobCount = 0,
  initialData,
  onInitialDataApplied,
  createdSongs = [],
  importedSongs = [],
  pendingAudioSelection,
  onAudioSelectionApplied,
  onSongCreated,
  onReferenceTracksChanged,
  onImportCreated,
  waitForJobsToDrain,
  incrementPendingClicks,
  decrementPendingClicks,
  createTempSongForClick,
  updateTempSongForClick,
  removeTempSongForClick,
  registerPreflightAbort,
  unregisterPreflightAbort,
}) => {
  const { isAuthenticated, token, user } = useAuth();
  const { t, language } = useI18n();

  // `t()` renvoie la clé elle-même quand la traduction manque. Le motif
  // `tf('x', 'repli')` recevait donc toujours une chaîne non vide à gauche et
  // n'appliquait jamais le repli — d'où des libellés bruts comme
  // « generationSeed » affichés à l'écran. `tf()` détecte le cas « clé revenue
  // inchangée » et bascule sur le repli.
  const tf = useCallback((key: string, fallback: string): string => {
    // `key` may legitimately be absent from the translation files: that is exactly the case this helper exists for.
    const value = t(key as TranslationKey);
    return !value || value === key ? fallback : value;
  }, [t]);


  // Mode

  // Simple Mode
  const [songDescription, setSongDescription] = useState(() => localStorage.getItem('ace-songDescription') || '');

  // Contenu du morceau
  const [lyrics, setLyricsRaw] = useState(() => localStorage.getItem('ace-lyrics') || '');
  const [style, setStyleRaw] = useState(() => localStorage.getItem('ace-style') || '');
  const [title, setTitle] = useState(() => localStorage.getItem('ace-title') || '');

  // Undo history for lyrics and style
  const lyricsHistoryRef = useRef<string[]>([]);
  const styleHistoryRef = useRef<string[]>([]);
  const setLyrics = useCallback((val: string | ((prev: string) => string)) => {
    setLyricsRaw(prev => {
      const newVal = typeof val === 'function' ? val(prev) : val;
      if (prev && prev !== newVal) lyricsHistoryRef.current.push(prev);
      if (lyricsHistoryRef.current.length > 20) lyricsHistoryRef.current.shift();
      return newVal;
    });
  }, []);
  const setStyle = useCallback((val: string | ((prev: string) => string)) => {
    setStyleRaw(prev => {
      const newVal = typeof val === 'function' ? val(prev) : val;
      if (prev && prev !== newVal) styleHistoryRef.current.push(prev);
      if (styleHistoryRef.current.length > 20) styleHistoryRef.current.shift();
      return newVal;
    });
  }, []);
  const undoLyrics = useCallback(() => {
    const prev = lyricsHistoryRef.current.pop();
    if (prev !== undefined) setLyricsRaw(prev);
  }, []);
  const undoStyle = useCallback(() => {
    const prev = styleHistoryRef.current.pop();
    if (prev !== undefined) setStyleRaw(prev);
  }, []);

  // The generation settings: one state object (useGenerationSettings), read and set under their usual names.
  const { settings, setters, apply: applySettingValues } = useGenerationSettings({ vocalLanguage: language });
  const {
    instrumental, vocalLanguage, vocalGender, bpm, keyScale, timeSignature, duration, batchSize, bulkCount, thinking,
    enhance, getLrc, lmTemperature, lmTopK, lmTopP, useAdg, cfgIntervalStart, cfgIntervalEnd, customTimesteps,
    useCotMetas, useCotCaption, useCotLanguage, autogen, constrainedDecodingDebug, allowLmBatch, getScores, scoreScale,
    lmBatchChunkSize, isFormatCaption, trackName, completeTrackClasses, mixWithSource, mixStemLevel, fadeInDuration,
    fadeOutDuration, retakeEnabled,
  } = settings;
  const {
    setInstrumental, setVocalLanguage, setVocalGender, setBpm, setKeyScale, setTimeSignature, setDuration, setBatchSize,
    setBulkCount, setGuidanceScale, setThinking, setEnhance, setGetLrc, setInferenceSteps, setShift, setUseAdg,
    setSamplerMode, setSchedulerType, setDcwEnabled, setAudioCoverStrength, setCoverNoiseStrength, setCfgIntervalStart,
    setCfgIntervalEnd, setCustomTimesteps, setUseCotMetas, setUseCotCaption, setUseCotLanguage, setAutogen,
    setConstrainedDecodingDebug, setAllowLmBatch, setGetScores, setScoreScale, setLmBatchChunkSize, setIsFormatCaption,
    setTrackName, setCompleteTrackClasses, setMixWithSource, setMixStemLevel, setFadeInDuration, setFadeOutDuration,
    setRetakeEnabled,
  } = setters;

  // The vocals start in the language of the page (a French description asked for English words), and follow it until another one is chosen.
  const pageLanguageRef = useRef(language);
  useEffect(() => {
    const before = pageLanguageRef.current;
    pageLanguageRef.current = language;
    if (before !== language) setVocalLanguage((chosen) => (chosen === before ? language : chosen));
  }, [language, setVocalLanguage]);

  // Advanced Settings
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Simple / Custom: a VIEW only (same state, same payload), see CreateModeSwitch.tsx.
  const [createView, setCreateView] = useState<CreateView>(readCreateView);
  const simpleView = createView === 'simple';
  const changeCreateView = (v: CreateView) => { setCreateView(v); saveCreateView(v); };
  const [randomSeed, setRandomSeed] = useState(true);
  const [seed, setSeed] = useState(-1);

  // -1 signifie "aleatoire" pour le moteur : eteindre l'interrupteur sans
  // saisir de nombre ne fixait donc rien du tout. On tire une graine reelle
  // au moment de la bascule, comme le font les interfaces de diffusion.
  const toggleRandomSeed = () => {
    setRandomSeed((prev) => {
      const next = !prev;
      if (!next && (seed === -1 || seed === 0)) {
        setSeed(Math.floor(Math.random() * 4294967295));
      }
      return next;
    });
  };
  // The language model: chosen, loaded in the engine, on disk, OpenRouter instead (useLmState.ts).
  const lm = useLmState({ t, tf });
  const {
    lmBackend, setLmBackend, lmModel, setLmModel, activeLmModel, serverPollSeen, lmEditingRef, lmOnDisk, lmApplyError, useOpenRouter,
    setUseOpenRouter, vae, setVae, activeVae,
  } = lm;
  const [lastOpenRouterModelId, setLastOpenRouterModelId] = useState<string | null>(null);

  // Local AI cover (SDXL Turbo, GPU) — independent toggle, default OFF.
  const [useAiCover, setUseAiCover] = useState<boolean>(() => aiCoverStorage.get());
  useEffect(() => { aiCoverStorage.set(useAiCover); }, [useAiCover]);


  // LM Parameters (under Expert)
  const [showLmParams, setShowLmParams] = useState(false);

  // LoRA — l'état complet vit dans <LoraPanel />, seul loraLoaded remonte ici
  // (paramètres de génération + désactivation de thinking/useAdg).
  const [loraLoaded, setLoraLoaded] = useState(false);
  const settingsLoadedRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** Sets each setting given in one update, and what follows from it: the retake switch from its variance; a guidance
   *  given by hand (a song, a file) is no longer the Studio's automatic one. */
  const applySettings = (values: Partial<SettingValues>) => {
    applySettingValues(values as Partial<GenerationSettings>);
    if (values.retakeVariance !== undefined) setRetakeEnabled(Number(values.retakeVariance) > 0);
    if (values.guidanceScale !== undefined) guidanceAutoRef.current = false;
  };

  // Auto-save, a second after the last change. The JSON text is the dependency: the object is new at each render.
  const serverSettingsJson = JSON.stringify(settingsForServer(settings));
  React.useEffect(() => {
    if (!token || !settingsLoadedRef.current) return;
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      settingsApi.save(JSON.parse(serverSettingsJson), token).catch(() => {});
    }, 1000);
  }, [token, serverSettingsJson]);

  // Save input fields to localStorage
  React.useEffect(() => { localStorage.setItem('ace-songDescription', songDescription); }, [songDescription]);
  React.useEffect(() => { localStorage.setItem('ace-lyrics', lyrics); }, [lyrics]);
  React.useEffect(() => { localStorage.setItem('ace-style', style); }, [style]);
  React.useEffect(() => { localStorage.setItem('ace-title', title); }, [title]);

  // Load settings on mount (once)
  const settingsLoadedOnceRef = useRef(false);
  React.useEffect(() => {
    if (!token || settingsLoadedOnceRef.current) return;
    settingsLoadedOnceRef.current = true;
    settingsApi.get(token).then(raw => {
      // Shift, DCW (and on a Turbo the sampler) come from the model, not from the last session: see withoutModelSettings.
      applySettings(settingsFromServer(withoutModelSettings(raw, selectedModel)));
      settingsLoadedRef.current = true;
    }).catch(() => { settingsLoadedRef.current = true; });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, at the first sign-in; applySettings is redefined on each render, selectedModel is read as it is then
  }, [token]);

  // The engine: the model shown, its state, the models it offers, the longest song (useEngineModel.ts). Its poll shows
  // the model the engine runs, with that model's settings: through selectModel, set below with the settings.
  const selectModelRef = useRef<(model: string, options?: { keepSettings?: boolean }) => void>(() => {});
  const {
    selectedModel, setSelectedModel, modelSwitchStatus, setModelSwitchStatus, modelLoadingState, fetchedModels,
    setFetchedModels, activeMaxDuration,
  } = useEngineModel({ lm, selectModel: (model, options) => selectModelRef.current(model, options), isGenerating });
  

  // Fallback model list when backend is unavailable
  // Model metadata
  // Map model ID to short display name
  // Check if model is a turbo variant (no CFG, max ~20 steps, euler only)
  const turboActive = isTurboModel(selectedModel);

  // Fenetre « Analyser l'audio » : s'ouvre toute seule pour un fichier importe ou un enregistrement (si l'option est active),
  // jamais pour un audio pris dans la bibliotheque ; le bouton du lecteur l'ouvre a la demande.
  const [analysisTarget, setAnalysisTarget] = useState<{ url: string; title: string } | null>(null);
  const [analysisAuto, setAnalysisAuto] = useState(() => {
    try { return localStorage.getItem('ace-analysis-auto') !== '0'; } catch { return true; }
  });
  const changeAnalysisAuto = (value: boolean) => {
    setAnalysisAuto(value);
    try { localStorage.setItem('ace-analysis-auto', value ? '1' : '0'); } catch { /* ignore */ }
  };
  const offerAnalysis = (url: string, title?: string) => {
    if (analysisAuto && token) setAnalysisTarget({ url, title: title ? title.replace(/\.[^/.]+$/, '') : url });
  };

  // The audio field (reference / source, mode menu, library, uploads, what a cover takes from its source): useAudioSource.ts.
  const audioSource = useAudioSource({
    sayFailure: (error) => { const key = failureKey(error); return key && t(key); },
    token, createdSongs, importedSongs, onReferenceTracksChanged, onImportCreated, pendingAudioSelection, onAudioSelectionApplied,
    setAudioCoverStrength, setCoverNoiseStrength, offerAnalysis, analysisAuto,
    signInMessages: { upload: t('signInToUpload'), process: t('signInFirst') },
    reversedSuffix: t('reversedSuffix'),
    speedLabel: (factor: number) => `×${factor.toLocaleString(language)}`,
    extendedSuffix: t('extendedSuffix'),
    melodySuffix: t('melodySuffix'),
    melodyMessages: { NO_NOTES: t('melodyNoNotes'), TOO_LONG: t('melodyTooLong'), BAD_MIDI: t('melodyBadMidi') },
    title, setTitle, style, setStyle, lyrics, setLyrics, bpm, setBpm, keyScale, setKeyScale, timeSignature, setTimeSignature,
    vocalLanguage, setVocalLanguage, instrumental, setInstrumental,
  });
  const {
    activeAudioTitle, activeAudioUrl, audioModalTab, audioModalTarget, audioMode, cancelTranscription,
    deleteReferenceTrack, fetchReferenceTracks, getAudioLabel, handleFileSelect, isLoadingTracks,
    isTranscribingReference, isUploadingReference, isUploadingSource, recordTrackDuration, referenceAudioRef,
    referenceAudioTitle, referenceAudioUrl, referenceInputRef, referenceTracks, setAudioMode, setReferenceDuration,
    setReferencePlaying, setReferenceTime, setShowAudioModal, setSourceDuration, setSourcePlaying, setSourceTime,
    showAudioModal, sourceAudioRef, sourceAudioTitle, sourceAudioUrl, sourceDuration, sourceInputRef, uploadError,
    uploadReferenceTrack, useReferenceTrack, cropDone, cropSource, extendSeconds, taskType, setTaskType,
    repaintingStart, setRepaintingStart, repaintingEnd, setRepaintingEnd, audioCodes, setAudioCodes,
  } = audioSource;


  // True while the guidance was set to the per-track start value by the Studio (and not touched by the user since):
  // only then does leaving the per-track modes put the usual base value back.
  const guidanceAutoRef = useRef(false);

  // The settings that belong to a model, set when a model is chosen: at start, from the menu, or when the engine is
  // found running another one. It is an action, not an effect on `selectedModel`: Reuse selects a song's model and
  // keeps the song's own settings (selectModel with keepSettings), without a flag telling an effect to skip one run.
  const applyModelDefaults = (model: string) => {
    const turbo = isTurboModel(model);
    // DCW (Differential Correction in Wavelet domain) — l'etat initial
    // (useState(true)) restait fige quel que soit le modele, envoyant
    // systematiquement dcwEnabled=true au serveur, y compris pour les
    // modeles non-turbo (base/sft) — un son deforme/granuleux en resultait,
    // meme apres avoir corrige le repli cote serveur (acestep.ts), puisque
    // cette valeur explicite ne laissait jamais ce repli s'appliquer.
    // Aligne desormais sur turbo, comme les autres reglages ci-dessous.
    setDcwEnabled(turbo);
    // Steps & guidance
    if (turbo) {
      setInferenceSteps(8);
      guidanceAutoRef.current = false;
      setGuidanceScale(defaultGuidance(true, false));
      setUseAdg(false);
      setShift(3.0); // the turbo schedule is built for shift 3 (8 steps)
      // Turbo: only euler + linear
      setSamplerMode('euler');
      setSchedulerType('linear');
    } else {
      // A merge starts from the steps and guidance judged best for it (MODEL_INFO); other models from the Base/SFT defaults.
      setInferenceSteps(MODEL_INFO[model]?.steps ?? 50);
      // A per-track task (Lego...) on a base model starts lower, whichever came first: the mode or the model.
      const trackStart = isTrackAudioMode(audioMode) && isPureBaseModel(model);
      guidanceAutoRef.current = trackStart;
      setGuidanceScale(trackStart ? defaultGuidance(false, true) : MODEL_INFO[model]?.guidance ?? defaultGuidance(false, false));
      setUseAdg(true);
      setShift(1.0); // base and SFT: even schedule (about 50 steps)
    }
    // Steps and guidance the user set by hand for this model come back (see modelPrefs).
    const prefs = getModelPrefs(model);
    if (prefs.inferenceSteps !== undefined) {
      setInferenceSteps(Math.min(Math.max(1, Math.round(prefs.inferenceSteps)), turbo ? 20 : 200));
    }
    if (prefs.guidanceScale !== undefined && !turbo) {
      guidanceAutoRef.current = false;
      setGuidanceScale(prefs.guidanceScale);
    }
    // LM backend: XL models (~19GB) don't fit with vLLM (~9GB) on 24GB
    if (model.includes('xl')) {
      setLmBackend('pt');
    } else {
      setLmBackend('vllm');
    }
  };
  /** Shows `model` as the selected one; its settings come with it unless `keepSettings` (Reuse of a song). */
  const selectModel = (model: string, options?: { keepSettings?: boolean }) => {
    setSelectedModel(model);
    if (!options?.keepSettings) applyModelDefaults(model);
  };
  // The engine's poll and refreshModels call it through this ref (useEngineModel).
  selectModelRef.current = selectModel;
  // The model shown at start gets its settings once (later choices go through selectModel).
  useEffect(() => { applyModelDefaults(selectedModel); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Entering Lego / Extract / Complete on a base model: guidance 5 (instead of 7), unless the user already changed it.
  // Leaving them: back to 7, only if 5 is still the value the Studio put there. Updaters keep this safe next to the model effect.
  useEffect(() => {
    if (isTrackAudioMode(audioMode) && isPureBaseModel(selectedModel)) {
      setGuidanceScale((prev) => {
        if (prev !== BASE_GUIDANCE) return prev;
        guidanceAutoRef.current = true;
        return TRACK_TASK_GUIDANCE;
      });
    } else if (guidanceAutoRef.current) {
      guidanceAutoRef.current = false;
      setGuidanceScale((prev) => (prev === TRACK_TASK_GUIDANCE ? BASE_GUIDANCE : prev));
    }
  }, [audioMode, selectedModel, setGuidanceScale]);

  // Auto-disable thinking and ADG when LoRA is loaded
  useEffect(() => {
    if (loraLoaded) {
      setThinking(false); // nothing to do when already off
      setUseAdg(false);
    }
  }, [loraLoaded, setThinking, setUseAdg]);

  // Load generation parameters from JSON file
  const handleLoadParamsFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = JSON.parse(ev.target?.result as string);
        if (data.lyrics !== undefined) setLyrics(data.lyrics);
        if (data.style !== undefined) setStyle(data.style);
        if (data.title !== undefined) setTitle(data.title);
        if (data.caption !== undefined) setStyle(data.caption);
        applySettings(settingsFromFile(data));
        if (data.seed !== undefined) { setSeed(data.seed); setRandomSeed(false); }
        if (data.task_type !== undefined) {
          setTaskType(data.task_type);
          // Le bloc AUDIO pilote desormais le taskType : on realigne le mode
          // pour que l'UI ne contredise pas les parametres restaures.
          if (data.task_type === 'repaint') setAudioMode('repaint');
          else if (data.task_type === 'cover' || data.task_type === 'audio2audio') setAudioMode('cover');
        }
        if (data.audio_codes !== undefined) setAudioCodes(data.audio_codes);
        if (data.repainting_start !== undefined) setRepaintingStart(data.repainting_start);
        if (data.repainting_end !== undefined) setRepaintingEnd(data.repainting_end);
      } catch {
        console.error('Failed to parse parameters JSON');
      }
    };
    reader.readAsText(file);
    e.target.value = ''; // reset so same file can be reloaded
  };

  // Reuse of a song made with another model than the loaded one: the song's model settings wait for the user's choice.
  // "Load" goes the menu's way (download if needed, then load) and keeps the song's settings instead of that model's
  // defaults. "Keep" leaves the loaded model and its settings.
  // (Before, Reuse only showed the song's model: two seconds later the poll put the loaded one back, and its defaults
  // replaced the song's steps, shift and DCW.)
  const [reuseModelChoice, setReuseModelChoice] = useState<{ model: string; settings: Partial<SettingValues> } | null>(null);
  const [requestedModel, setRequestedModel] = useState<{ model: string; keepSettings?: boolean } | null>(null);
  const loadReuseModel = () => {
    if (!reuseModelChoice) return;
    if (reuseModelChoice.model !== selectedModel) setRequestedModel({ model: reuseModelChoice.model, keepSettings: true });
    applySettings(reuseModelChoice.settings);
    setReuseModelChoice(null);
  };

  // A song loaded from its menu fills fields the Simple view does not show: the Custom view opens.
  useEffect(() => {
    if (initialData || pendingAudioSelection) { setCreateView('custom'); saveCreateView('custom'); }
  }, [initialData, pendingAudioSelection]);

  // Reuse Effect - must be after all state declarations
  useEffect(() => {
    if (initialData) {
      const s = initialData.song;
      const p = s.generationParams || {};
      setLyrics(s.lyrics || p.lyrics || '');
      setStyle(s.style || p.style || '');
      setTitle(s.title || '');
      setInstrumental(p.instrumental ?? (s.lyrics?.length === 0));
      // The settings the song was made with (see GENERATION_SETTINGS). Those of the model (steps, guidance, shift,
      // DCW, sampler…) only apply with the song's model: when another one is loaded, the panel asks first.
      const { general, model } = splitModelSettings(settingsFromSong(p));
      applySettings(general);
      if (!p.ditModel || p.ditModel === selectedModel) {
        applySettings(model);
        setReuseModelChoice(null);
      } else {
        setReuseModelChoice({ model: p.ditModel, settings: model });
      }
      if (p.seed !== undefined && p.seed >= 0) { setSeed(p.seed); setRandomSeed(false); }
      lm.keepUntilApplied(p.lmModel, p.lmBackend);
      onInitialDataApplied?.();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a song reused: applied once when it arrives, with the panel as it is then
  }, [initialData]);




  useEffect(() => {
    if (duration > activeMaxDuration) {
      setDuration(activeMaxDuration);
    }
  }, [duration, activeMaxDuration, setDuration]);




  // The click reads the fields after its pre-flight has awaited: refs give the values streamed in meanwhile.
  const styleRef = useRef(style); styleRef.current = style;
  const lyricsTextRef = useRef(lyrics); lyricsTextRef.current = lyrics;
  const titleRef = useRef(title); titleRef.current = title;
  const settingsRef = useRef(settings); settingsRef.current = settings;

  // The switch is on by default, also without a key: OpenRouter only counts once a key and a model are set. The local model takes over.
  const isOpenRouterConfigured = useSyncExternalStore(llmStorage.onOpenRouterChange, llmStorage.isOpenRouterConfigured);
  const openRouterReady = useOpenRouter && isOpenRouterConfigured;
  const localLmReady = Boolean(activeLmModel);
  // With neither, the AI buttons keep asking OpenRouter: its error says that the key is missing.
  const assistByOpenRouter = useOpenRouter && (isOpenRouterConfigured || !localLmReady);

  // The AI buttons of the style and lyrics fields (useAiAssist.ts).
  const {
    handleAiGenerate, handleFormat, orHook, isGenLyricsActive, isFmtLyricsActive, isGenStyleActive, isFmtStyleActive,
    orRunning,
  } = useAiAssist({
    useOpenRouter: assistByOpenRouter, token, style, lyrics, settings, lmModel, lmBackend,
    setStyle, setLyrics, setBpm, setDuration, setKeyScale, setTimeSignature, setIsFormatCaption,
    setLastOpenRouterModelId, t, languageToWrite: languageToWrite(vocalLanguage, style, language, t),
  });


  const formatTime = (time: number) => {
    if (!Number.isFinite(time) || time <= 0) return '0:00';
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  };

  // A cover, a repaint or a track task keeps the source's length: the slider would have no effect.
  const durationLockedBySource = isDurationLockedBySource(taskType, !!sourceAudioUrl);
  const lyricsRoom = instrumental || durationLockedBySource ? null : roomForLyrics(lyrics, duration, bpm, activeMaxDuration);
  const isRepaintMode = audioMode === 'repaint';
  // Extend mode: a repaint that starts EXTEND_OVERLAP s before the end of the source and goes extendSeconds past it
  // (the engine pads the source with silence and fills it).
  const isExtendMode = audioMode === 'extend';
  // Extend: what is generated after the end of the source.
  const outpaint = isExtendMode ? { overlap: EXTEND_OVERLAP, added: extendSeconds } : null;
  const extendWaitsForLength = outpaint !== null && Boolean(sourceAudioUrl) && !(sourceDuration > 0);
  // Crop mode, whole song loaded: the part to keep is chosen on the waveform (the repaint region), then cut.
  const isCropSelecting = audioMode === 'crop' && Boolean(sourceAudioUrl) && !cropDone;
  const isRegionSelecting = isCropSelecting;
  const cropEnd = repaintingEnd < 0 ? sourceDuration : repaintingEnd;
  const cropRegionUsable = sourceDuration > 0 && cropEnd - repaintingStart >= 1
    && (repaintingStart > 0.05 || cropEnd < sourceDuration - 0.05);
  const applyCrop = async () => {
    if (!cropRegionUsable) return;
    if (await cropSource(repaintingStart, cropEnd)) {
      setRepaintingStart(0);
      setRepaintingEnd(-1);
    }
  };
  // Lego, Extract, Complete : taches par piste, reservees aux modeles base purs.
  const isTrackMode = audioMode === 'lego' || audioMode === 'extract' || audioMode === 'complete';
  const isLegoMode = audioMode === 'lego';
  const modelIsBase = isPureBaseModel(selectedModel);
  // Region de travail du Lego : le moteur veut 3 s au moins ; un mix n'est fait que si elle couvre tout l'audio.
  const legoRegionEnd = repaintingEnd < 0 ? sourceDuration : repaintingEnd;
  const legoRegionTooShort = isLegoMode && legoRegionEnd > 0 && legoRegionEnd - repaintingStart < 3;
  const legoRegionPartial = isLegoMode && (repaintingStart > 0.05 || (repaintingEnd >= 0 && sourceDuration > 0 && repaintingEnd < sourceDuration - 0.1));
  const trackModeBlock: string | null = !isTrackMode ? null
    : !modelIsBase ? tf('trackNeedsBase', 'This mode needs a pure base model (for example XL Base), not a turbo or SFT one.')
    : !sourceAudioUrl.trim() ? tf('trackNeedsAudio', 'Load a source audio first: without it this task cannot start.')
    : (audioMode === 'complete' ? completeTrackClasses.trim() === '' : trackName.trim() === '')
      ? tf('trackNeedsChoice', 'Choose at least one track.')
      : null;


  // --- Pre-vol OpenRouter : conditions de declenchement --------------------
  // Le pre-vol se declenche des que les PAROLES sont vides : c'est le champ
  // que personne d'autre ne remplit (le LM local sait ecrire des paroles mais
  // pas de style, et rien ne les genere sur la route text2music standard).
  // Exiger aussi un style vide, comme dans une premiere version, laissait le
  // cas « style ecrit + paroles vides » sans aucun redacteur.
  // The Simple view hides the style and the lyrics: a generation from it leaves them out and works from the description (the pre-flight
  // writes them); they stay as they are for the Custom view. The title and the quick settings are shown in both, so they count in both.
  const sentStyle = simpleView ? '' : style;
  const sentLyrics = simpleView ? '' : lyrics;
  // Nor for a track task: with a description left over from another song, Extract had a whole song written, whose style replaced the track asked for.
  const canExpand = Boolean(songDescription.trim()) && !cleanText(sentLyrics) && !isTrackTask(taskType);
  const preflightWillRun = openRouterReady && canExpand;
  // Sans OpenRouter, le LM local du moteur (create_sample) developpe la
  // description a la place, a condition qu'il soit charge.
  const localPreflightWillRun = !openRouterReady && localLmReady && canExpand;
  const anyPreflightWillRun = preflightWillRun || localPreflightWillRun;
  // Ce que le pre-vol comblera reellement : un champ deja rempli par
  // l'utilisateur n'est jamais ecrase (voir la resolution des eff* plus bas).
  const preflightWillFillStyle = anyPreflightWillRun && !sentStyle.trim();
  // Quand la demande tient deja debout (la regle du serveur), un echec du
  // pre-vol ne doit pas faire tomber la generation : on part sans le brouillon.
  const payloadValidWithoutDraft =
    hasSongInput({ style: sentStyle, lyrics: cleanText(sentLyrics), referenceAudioUrl, sourceAudioUrl });
  // Description saisie, rien pour la developper, et rien d'autre a envoyer :
  // le serveur refuserait la requete (400).
  const descriptionCannotBeUsed =
    Boolean(songDescription.trim()) && !payloadValidWithoutDraft && !openRouterReady && !localLmReady;

  // Cover sans fichier source charge : AUDIO_MODE_MAP['cover'].field ===
  // 'source', donc sans sourceAudioUrl le taskType retombe silencieusement
  // sur 'text2music' — Force/Fidelite (reglees pour transformer un signal
  // existant) s'appliquent alors a une generation text-to-music pure, sans
  // rapport avec ce qu'elles controlent. Observe empiriquement comme du
  // gresillement. Le mode reste utilisable, mais l'utilisateur doit savoir
  // qu'il ne fait pas un cover.
  const coverModeMissingSource = needsSource(audioMode) && !sourceAudioUrl.trim();

  // Regroupe les deux raisons qui doivent griser le bouton Creer. Les
  // messages restent distincts (l'un est une erreur bloquante de charge
  // utile, l'autre un garde-fou d'usage) mais le bouton se comporte pareil
  // dans les deux cas : desactive, avec l'explication correspondante.
  // Rien du tout a envoyer : ni description, ni style, ni paroles, ni audio.
  // Le serveur repond 400 (voir generate.ts), l'utilisateur ne verrait que
  // « La generation a echoue » : on grise le bouton avant.
  const nothingToSend = hasNothingToSend({ description: songDescription, style, lyrics, referenceAudioUrl, sourceAudioUrl }, createView);
  const nothingToSendReason = simpleView
    ? tf('errDescribeFirst', 'Décris ta chanson pour pouvoir créer.')
    : tf('errFillStyleOrLyrics', 'Remplis Style ou Paroles (ou charge un audio) pour pouvoir créer.');
  // Before the engine has answered once, its language model is not known: it is loading, nothing is missing.
  // Stopped for good, waiting would be in vain.
  const { stopped } = modelLoadingState;
  const descriptionBlockReason = stopped ? t(engineAbsence(stopped)) : serverPollSeen ? t('errNothingToGenerate') : t('waitLocalLm');
  const blockGenerateReason = nothingToSend
    ? nothingToSendReason
    : descriptionCannotBeUsed
    ? descriptionBlockReason
    : coverModeMissingSource
      ? tf('warnCoverNoSource', 'Sans audio chargé, Cover génère du texte-à-musique — dépose un fichier pour un vrai cover.')
      : isCropSelecting
        ? t('cropFirst')
        : extendWaitsForLength
          ? t('durationFromSourcePending')
          : trackModeBlock;

  // "Apply LM settings" (useLmState): its progress shows as the model switch status.
  // A LoRA the reload dropped and the server could not put back is shown unloaded (otherwise songs would come out without it).
  const handleApplyLmSettings = () => lm.applySettings({
    token, selectedModel, setStatus: setModelSwitchStatus, onLoraLost: () => setLoraLoaded(false),
  });

  // What an empty Style box leaves the song with, shown in grey in the box.
  const favoriteStyle = useFavoriteStyle(token);
  const styleUse = emptyStyleUse({ taskType, lmLoaded: !!activeLmModel, thinking, enhance, useCotCaption, hasFavorite: !!favoriteStyle });

  // What a click sends: the song's fields and the request of each job, once the pre-flight draft (if any) is known.
  const titled = (name: string) => titleWithTrack(name, taskType, trackName, completeTrackClasses, (track) => trackLabel(track, tf).toLocaleLowerCase(language));
  const prepareRequest = (d: SongDraft | null) => {
    // Priorite : ce que l'utilisateur a ecrit dans le champ, puis le brouillon
    // du pre-vol de ce clic, puis la ref (derniere generation streamee).
    // L'ordre inverse ecrasait un style saisi a la main par la caption du LLM.
    // The favorite is put in here, not left to the server: a vocal gender would make the style « Male vocals », no longer empty for it.
    const emptyStyle = styleUse === 'favorite' ? favoriteStyle?.style ?? '' : '';
    const latest = settingsRef.current;
    const songOf = songFields({ style: sentStyle, lyrics: sentLyrics, title }, settings, d, {
      style: (simpleView ? '' : styleRef.current.trim()) || emptyStyle, lyrics: simpleView ? '' : lyricsTextRef.current, title: titleRef.current,
      bpm: latest.bpm, keyScale: latest.keyScale, timeSignature: latest.timeSignature, duration: latest.duration,
    }, taskType);
    const fields = { ...songOf, effTitle: titled(songOf.effTitle || (isTrackTask(taskType) ? sourceAudioTitle : '')) };
    // Everything the request reads besides the song's fields (see components/generationPayload.ts).
    const payloadState: PayloadState = {
      ...settings, selectedModel, turboActive, activeLmModel, lmBackend, lmModel, useAiCover, songDescription,
      // Read from llmStorage, not from `lastOpenRouterModelId`: a state set during the pre-flight may not be visible yet.
      openrouterModel: (openRouterReady ? llmStorage.getOpenRouter().model : '') || lastOpenRouterModelId,
      randomSeed, referenceAudioUrl, sourceAudioUrl, referenceAudioTitle, sourceAudioTitle, sourceDuration, audioCodes,
      audioMode, taskType, outpaint, repaintingStart, repaintingEnd, loraLoaded,
    };

    return (job: JobSlot) => buildGenerationPayload(payloadState, fields, job);
  };

  // The click on Create: guards, placeholder cards, pre-flight queue, then one submission per job (useGenerateClick.ts).
  // The pre-flight flags it returns are shown under the Create button.
  const { handleGenerate, preflightFailed, localPreflightFailed } = useGenerateClick({
    blocked: Boolean(descriptionCannotBeUsed || coverModeMissingSource || trackModeBlock),
    preflightWillRun, localPreflightWillRun, payloadValidWithoutDraft, token,
    bulkCount, setBulkCount, randomSeed, seed, title: title && titled(title), style: sentStyle, lyrics: sentLyrics, songDescription, selectedModel,
    vocalLanguage: instrumental ? vocalLanguage : languageToWrite(vocalLanguage, songDescription, language, t), instrumental, duration, thinking, lmTemperature, lmTopK, lmTopP,
    setLastOpenRouterModelId, prepareRequest, onGenerate,
    incrementPendingClicks, decrementPendingClicks, createTempSongForClick, removeTempSongForClick,
    updateTempSongForClick, registerPreflightAbort, unregisterPreflightAbort, waitForJobsToDrain,
  });

  // Reflects whichever target (reference/source) the audio modal is
  // currently uploading for — see uploadReferenceTrack.
  const isUploadingModalTarget = audioModalTarget === 'source' ? isUploadingSource : isUploadingReference;

  // Regroupement pour CotDebugToggles — dix booléens uniformes, un seul
  // callback plutôt que dix props onChange individuelles.
  const cotDebugValues: CotDebugTogglesValues = {
    useAdg, allowLmBatch, useCotMetas, useCotCaption, useCotLanguage,
    autogen, constrainedDecodingDebug, isFormatCaption, getScores, getLrc,
  };
  const cotDebugSetters: Record<keyof CotDebugTogglesValues, () => void> = {
    useAdg: () => setUseAdg(!useAdg),
    allowLmBatch: () => setAllowLmBatch(!allowLmBatch),
    useCotMetas: () => setUseCotMetas(!useCotMetas),
    useCotCaption: () => setUseCotCaption(!useCotCaption),
    useCotLanguage: () => setUseCotLanguage(!useCotLanguage),
    autogen: () => setAutogen(!autogen),
    constrainedDecodingDebug: () => setConstrainedDecodingDebug(!constrainedDecodingDebug),
    isFormatCaption: () => setIsFormatCaption(!isFormatCaption),
    getScores: () => setGetScores(!getScores),
    getLrc: () => setGetLrc(!getLrc),
  };
  const handleCotDebugToggle = (key: keyof CotDebugTogglesValues) => cotDebugSetters[key]();


  // Style box left empty: say in grey what the generation will really use (see utils/emptyStyle.ts).
  const emptyStylePlaceholder = (() => {
    switch (styleUse) {
      case 'lm': return t('styleEmptyLm');
      case 'favorite': return t('styleEmptyFavorite').replace('{name}', favoriteStyle?.name ?? '');
      case 'none': return t('styleEmptyNone');
      default: return t('stylePlaceholder');
    }
  })();

  return (
    <div
      className="relative flex flex-col h-full bg-zinc-50 dark:bg-suno-panel w-full overflow-y-auto custom-scrollbar transition-colors duration-300"
    >
      {/* No overlay — drop targets are the Reference and Cover fields themselves */}
      <div className="p-4 pt-14 md:pt-4 pb-24 lg:pb-32 space-y-5">
        <input
          ref={referenceInputRef}
          type="file"
          accept="audio/*,.mid,.midi"
          onChange={(e) => handleFileSelect(e, 'reference')}
          className="hidden"
        />
        <input
          ref={sourceInputRef}
          type="file"
          accept="audio/*,.mid,.midi"
          onChange={(e) => handleFileSelect(e, 'source')}
          className="hidden"
        />
        <audio
          ref={referenceAudioRef}
          src={referenceAudioUrl || undefined}
          onPlay={() => setReferencePlaying(true)}
          onPause={() => setReferencePlaying(false)}
          onEnded={() => setReferencePlaying(false)}
          onTimeUpdate={(e) => setReferenceTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setReferenceDuration(e.currentTarget.duration || 0)}
        />
        <audio
          ref={sourceAudioRef}
          src={sourceAudioUrl || undefined}
          onPlay={() => setSourcePlaying(true)}
          onPause={() => setSourcePlaying(false)}
          onEnded={() => setSourcePlaying(false)}
          onTimeUpdate={(e) => setSourceTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setSourceDuration(e.currentTarget.duration || 0)}
        />

        {/* Header kept at the top while the panel scrolls: model, Simple / Custom, instrumental (Simple) and the
            record button (Custom). Solid background, no backdrop blur: a blur would make it the containing block of
            the recorder's fixed modal. The soft fade below it matches the width of the cards. */}
        <div data-testid="create-sticky-header" className="sticky top-0 z-20 -mx-4 px-4 -mt-14 pt-14 md:-mt-4 md:pt-4 pb-3 bg-zinc-50 dark:bg-suno-panel space-y-4">
        <ModelMenu
          selectedModel={selectedModel}
          selectModel={selectModel}
          modelLoadingState={modelLoadingState}
          fetchedModels={fetchedModels}
          setFetchedModels={setFetchedModels}
          modelSwitchStatus={modelSwitchStatus}
          setModelSwitchStatus={setModelSwitchStatus}
          token={token}
          lmModel={lmModel}
          lmBackend={lmBackend}
          lmEditingRef={lmEditingRef}
          requestedModel={requestedModel}
          onRequestHandled={() => setRequestedModel(null)}
        />
        {reuseModelChoice && (
          <div data-testid="reuse-model-choice" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 space-y-2">
            <p>{fillTemplate(t('reuseOtherModel'), { song: getModelDisplayName(reuseModelChoice.model), current: getModelDisplayName(selectedModel) })}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={loadReuseModel}
                className="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-white hover:bg-amber-600">
                {fillTemplate(t('reuseLoadModel'), { name: getModelDisplayName(reuseModelChoice.model) })}
              </button>
              <button type="button" onClick={() => setReuseModelChoice(null)}
                className="rounded-lg border border-amber-400 px-3 py-1.5 font-medium hover:bg-amber-100 dark:hover:bg-amber-500/20">
                {fillTemplate(t('reuseKeepModel'), { name: getModelDisplayName(selectedModel) })}
              </button>
            </div>
          </div>
        )}
            <CreateModeSwitch
              view={createView}
              onChange={changeCreateView}
              hidden={{ audio: Boolean(referenceAudioUrl.trim() || sourceAudioUrl.trim()) }}
              instrumental={instrumental}
              onInstrumentalChange={setInstrumental}
              status={modelSwitchStatus}
              t={t}
              tf={tf}
            />

            {!simpleView && (<>
            {/* Enregistrement direct au micro — independant de la
                generation IA, voir VoiceRecorder.tsx */}
            <VoiceRecorder
              token={token}
              onSongCreated={(song) => {
                onSongCreated?.(song as Song);
                // A recording is a new audio like an import: analyze it (the library's audios are not analyzed by themselves).
                const rec = song as { audio_url?: string; audioUrl?: string; title?: string };
                const url = rec.audio_url || rec.audioUrl;
                if (url) offerAnalysis(url, rec.title);
              }}
              tf={tf}
            />

            </>)}
        <div aria-hidden="true" className="pointer-events-none absolute top-full left-4 right-4 h-3.5 rounded-b-lg bg-gradient-to-b from-zinc-50 dark:from-suno-panel to-transparent" />
        </div>

        {/* PANNEAU DE CRÉATION — mode unique depuis la suppression de
            Simple / Personnalisé. Les deux modes construisaient des charges
            utiles divergentes, source de plusieurs bugs (voir §12). */}
          <div className="space-y-5">


            {/* Song Description : en Simple toujours ; en Personnalise seulement si OpenRouter la developpe ou si elle contient deja du texte. */}
            {(simpleView || useOpenRouter || songDescription.trim()) && (
            <div className="bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 overflow-hidden">
              <div className="px-3 py-2.5 flex items-center justify-between border-b border-zinc-100 dark:border-white/5 bg-zinc-50 dark:bg-white/5">
                <span className="text-xs font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  {t('describeYourSong')}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    if (!token) return;
                    try {
                      const result = await generateApi.getRandomDescription(token);
                      setSongDescription(result.description);
                      // Don't override user's instrumental/language settings from random description
                    } catch (err) {
                      console.error('Failed to load random description:', err);
                    }
                  }}
                  title={tf('hintLoadRandom', 'Load random description')}
                  className="p-1 rounded-md text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-white/10 transition-colors"
                >
                  <Dices size={14} />
                </button>
              </div>
              <textarea
                value={songDescription}
                onChange={(e) => setSongDescription(e.target.value)}
                placeholder={t('songDescriptionPlaceholder')}
                className="w-full h-32 bg-transparent p-3 text-sm text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none resize-none"
              />
              {/* Le pre-vol n'est plus declenche par un mode mais par l'etat des
                  champs : on l'annonce, sinon le comportement est invisible. */}
              {anyPreflightWillRun && (
                <p className="px-3 pb-2.5 text-[10px] text-pink-500">
                  {preflightWillRun
                    ? (preflightWillFillStyle
                      ? tf('hintPreflightActive', 'OpenRouter développera cette description en style et paroles à la génération.')
                      : tf('hintPreflightLyricsOnly', 'OpenRouter écrira les paroles à partir de cette description. Le style saisi est conservé.'))
                    : (preflightWillFillStyle
                      ? tf('hintPreflightLocalActive', 'Le modèle local (LM) développera cette description en style et paroles à la génération.')
                      : tf('hintPreflightLocalLyricsOnly', 'Le modèle local (LM) écrira les paroles à partir de cette description. Le style saisi est conservé.'))}
                </p>
              )}
              {descriptionCannotBeUsed && (
                <p className={`px-3 pb-2.5 text-[10px] ${serverPollSeen || stopped === 'failed' ? 'text-red-500' : 'text-amber-500'}`}>{descriptionBlockReason}</p>
              )}
              {Boolean(songDescription.trim()) && !anyPreflightWillRun && !descriptionCannotBeUsed && (
                <p className="px-3 pb-2.5 text-[10px] text-zinc-400 dark:text-zinc-500">
                  {isTrackTask(taskType)
                    ? t('hintDescriptionNoTrack')
                    : cleanText(lyrics)
                    ? tf('hintPreflightSkipped', 'Des paroles sont déjà écrites : la description ne sera pas développée.')
                    : tf('hintPreflightNoOr', 'Ni OpenRouter ni le modèle local ne sont prêts : la description ne sera pas développée en paroles.')}
                </p>
              )}
            </div>
            )}

            {!simpleView && (<>
            {/* AUDIO — emplacement unique + menu de mode : voir AudioSlot.tsx. */}
            <AudioSlot
              audio={audioSource}
              settings={settings}
              setters={setters}
              taskType={taskType}
              repaintingStart={repaintingStart}
              repaintingEnd={repaintingEnd}
              onRepaintingStartChange={setRepaintingStart}
              onRepaintingEndChange={setRepaintingEnd}
              isRepaintMode={isRepaintMode}
              isLegoMode={isLegoMode}
              isRegionSelecting={isRegionSelecting}
              isTrackMode={isTrackMode}
              isExtendMode={isExtendMode}
              isCropSelecting={isCropSelecting}
              outpaintActive={outpaint !== null}
              coverModeMissingSource={coverModeMissingSource}
              cropRegionUsable={cropRegionUsable}
              onApplyCrop={() => void applyCrop()}
              track={{
                trackName, onTrackNameChange: setTrackName, completeTrackClasses, onCompleteTrackClassesChange: setCompleteTrackClasses,
                modelIsBase, mixWithSource, onMixWithSourceChange: setMixWithSource, mixLevel: mixStemLevel,
                onMixLevelChange: setMixStemLevel, regionTooShort: legoRegionTooShort, regionPartial: legoRegionPartial,
                styleEmpty: !style.trim(),
              }}
              onAnalyze={token ? () => setAnalysisTarget({ url: activeAudioUrl, title: activeAudioTitle || getAudioLabel(activeAudioUrl) }) : undefined}
              formatTime={formatTime}
              language={language}
              t={t}
              tf={tf}
            />

            <LyricsField
              lyrics={lyrics}
              onChange={setLyrics}
              instrumental={instrumental}
              onInstrumentalChange={setInstrumental}
              canUndo={lyricsHistoryRef.current.length > 0}
              onUndo={undoLyrics}
              ai={{
                useOpenRouter: assistByOpenRouter, orRunning, generating: isGenLyricsActive, formatting: isFmtLyricsActive,
                canGenerate: Boolean(style.trim()), canFormat: Boolean(cleanText(lyrics)),
                onGenerate: () => handleAiGenerate('lyrics'), onFormat: () => handleFormat('lyrics'), onCancel: () => orHook.cancel(),
                generateTitle: tf('aiGenerate', 'Generate lyrics from scratch'), formatTitle: tf('aiFormat', 'Enhance existing lyrics'),
              }}
              t={t}
            />

            </>)}

            {/* Langue du chant et genre de la voix — voir VocalSettings.tsx.
                Les trois valeurs restent ici : elles sont lues dans la
                construction de la charge utile et les appels LLM. */}
            <VocalSettings
              instrumental={instrumental}
              vocalLanguage={vocalLanguage}
              vocalGender={vocalGender}
              onVocalLanguageChange={setVocalLanguage}
              onVocalGenderChange={setVocalGender}
              t={t}
            />

            {/* LRC Toggle — in both modes, under the vocal settings: switching modes, the user finds it in the same place
                (in Simple it used to be hidden while still applied). */}
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide">
                  LRC
                </label>
                {/* Instrumental: no lyrics to time, so the switch shows off and cannot be turned on (the choice is kept for later). */}
                <button
                  type="button"
                  onClick={() => { if (!instrumental) setGetLrc(!getLrc); }}
                  disabled={instrumental}
                  title={instrumental ? t('lrcOffInstrumental') : undefined}
                  aria-label="LRC"
                  aria-pressed={getLrc && !instrumental}
                  data-testid="lrc-toggle"
                  className={`relative w-10 h-5 rounded-full transition-colors flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${getLrc && !instrumental ? 'bg-pink-500' : 'bg-zinc-300 dark:bg-zinc-600'}`}
                >
                  <span className={`absolute top-[2px] w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${getLrc && !instrumental ? 'left-[22px]' : 'left-[2px]'}`} />
                </button>
              </div>

            {!simpleView && (<>
            <StyleField
              style={style}
              onChange={setStyle}
              placeholder={emptyStylePlaceholder}
              enhance={enhance}
              onEnhanceChange={setEnhance}
              canUndo={styleHistoryRef.current.length > 0}
              onUndo={undoStyle}
              token={token}
              ai={{
                useOpenRouter: assistByOpenRouter, orRunning, generating: isGenStyleActive, formatting: isFmtStyleActive,
                canGenerate: Boolean(style.trim()), canFormat: Boolean(style.trim()),
                onGenerate: () => handleAiGenerate('style'), onFormat: () => handleFormat('style'), onCancel: () => orHook.cancel(),
                generateTitle: tf('aiGenerate', 'Generate style from scratch'), formatTitle: tf('aiFormat', 'Enhance existing style'),
              }}
              t={t}
            />

            </>)}

            {/* OpenRouter generation status — shown when a remote LLM run is in flight or just finished */}
            <GenerationStatusPanel
              state={orHook.state}
              onCancel={orHook.cancel}
              onRetry={orHook.retry}
              onDismiss={orHook.dismissError}
            />

            {/* Title Input */}
            <div className="bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 overflow-hidden">
              <div className="px-3 py-2.5 text-xs font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400 border-b border-zinc-100 dark:border-white/5 bg-zinc-50 dark:bg-white/5">
                {t('title')}
              </div>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('nameSong')}
                className="w-full bg-transparent p-3 text-sm text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-600 focus:outline-none"
              />
            </div>
          </div>

        {/* Quick Settings */}
        <div className="bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 p-4 space-y-4">
          <h3 className="text-xs font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wide flex items-center gap-2">
            <Sliders size={14} />
            {t('quickSettings')}
          </h3>

          {durationLockedBySource ? (
            <div className="flex items-center justify-between text-xs" data-testid="source-duration">
              <span className="font-medium text-zinc-600 dark:text-zinc-400">{t('duration')}</span>
              <span className="text-zinc-500">
                {sourceDuration > 0
                  ? outpaint
                    ? t('durationExtended')
                        .replace('{{time}}', formatTime(sourceDuration))
                        .replace('{{added}}', String(outpaint.added))
                        .replace('{{total}}', formatTime(sourceDuration + outpaint.added))
                    : t('durationFromSource').replace('{{time}}', formatTime(sourceDuration))
                  : t('durationFromSourcePending')}
              </span>
            </div>
          ) : (
          <EditableSlider
            label={t('duration')}
            value={duration}
            min={-1}
            max={activeMaxDuration}
            step={5}
            onChange={setDuration}
            formatDisplay={(val) => val === -1 ? t('auto') : `${val}${t('seconds')}`}
            title={''}
            autoLabel={t('auto')}
            helpText={`${t('auto')} - ${Math.round(activeMaxDuration / 60)} ${t('min')}`}
          />
          )}
          {lyricsRoom !== null && (
            <div className="flex items-center justify-between gap-2 text-xs text-amber-600 dark:text-amber-400" data-testid="lyrics-need-room">
              <span>{t('lyricsNeedRoom')}</span>
              <button type="button" onClick={() => setDuration(lyricsRoom)} className="shrink-0 font-medium underline hover:no-underline">
                {fillTemplate(t('lyricsGiveRoom'), { time: formatTime(lyricsRoom) })}
              </button>
            </div>
          )}

          <EditableSlider
            label="BPM"
            value={bpm}
            min={0}
            max={300}
            step={5}
            onChange={setBpm}
            formatDisplay={(val) => !val ? t('auto') : String(val)}
            autoLabel={t('auto')}
            helpText={durationLockedBySource ? t('tempoFollowsSource') : undefined}
          />

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">{t('key')}</label>
              <select aria-label={t('key')}
                value={keyScale}
                onChange={e => setKeyScale(e.target.value)}
                className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-xl px-2 py-1.5 text-xs text-zinc-900 dark:text-white focus:outline-none focus:border-pink-500 dark:focus:border-pink-500 transition-colors cursor-pointer [&>option]:bg-white [&>option]:dark:bg-zinc-800 [&>option]:text-zinc-900 [&>option]:dark:text-white"
              >
                <option value="">{t('auto')}</option>
                {KEY_SIGNATURES.filter(k => k).map(key => (
                  <option key={key} value={key}>{key}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">{t('time')}</label>
              <select aria-label={t('time')}
                value={timeSignature}
                onChange={e => setTimeSignature(e.target.value)}
                className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-xl px-2 py-1.5 text-xs text-zinc-900 dark:text-white focus:outline-none focus:border-pink-500 dark:focus:border-pink-500 transition-colors cursor-pointer [&>option]:bg-white [&>option]:dark:bg-zinc-800 [&>option]:text-zinc-900 [&>option]:dark:text-white"
              >
                <option value="">{t('auto')}</option>
                {TIME_SIGNATURES.filter(t => t).map(time => (
                  <option key={time} value={time}>{formatTimeSignature(time)}</option>
                ))}
              </select>
            </div>
          </div>

          <EditableSlider
            label={t('variations')}
            value={batchSize}
            min={1}
            max={4}
            step={1}
            onChange={setBatchSize}
            helpText={t('numberOfVariations')}
            title={tf('hintBatchVariations', 'Creates multiple variations in a single run. More variations = longer total time.')}
          />
        </div>

{/* LORA CONTROL PANEL */}
          <LoraPanel
            token={token}
            t={t}
            selectedModel={selectedModel}
            loraLoaded={loraLoaded}
            onLoadedChange={setLoraLoaded}
            isGenerating={isGenerating}
          />

        {!simpleView && (<>
        <AdvancedSettings
          open={showAdvanced}
          onToggleOpen={() => setShowAdvanced(!showAdvanced)}
          settings={settings}
          setters={setters}
          selectedModel={selectedModel}
          turboActive={turboActive}
          onInferenceStepsChange={(v) => { setInferenceSteps(v); rememberModelPref(selectedModel, { inferenceSteps: v }); }}
          onGuidanceScaleChange={(v) => { guidanceAutoRef.current = false; setGuidanceScale(v); rememberModelPref(selectedModel, { guidanceScale: v }); }}
          onLoadParamsFile={handleLoadParamsFile}
          uploadError={uploadError}
          guidance={{
            cfgIntervalStart, onCfgIntervalStartChange: setCfgIntervalStart,
            cfgIntervalEnd, onCfgIntervalEndChange: setCfgIntervalEnd,
            customTimesteps, onCustomTimestepsChange: setCustomTimesteps,
            scoreScale, onScoreScaleChange: setScoreScale,
            lmBatchChunkSize, onLmBatchChunkSizeChange: setLmBatchChunkSize,
          }}
          fades={{ fadeIn: fadeInDuration, fadeOut: fadeOutDuration, onFadeInChange: setFadeInDuration, onFadeOutChange: setFadeOutDuration }}
          useOpenRouter={useOpenRouter}
          onUseOpenRouterChange={setUseOpenRouter}
          lm={{
            lmBackend, onLmBackendChange: setLmBackend, lmModel, onLmModelChange: setLmModel, lmOnDisk,
            applyError: lmApplyError, lmEditingRef, modelSwitchStatus, onApply: handleApplyLmSettings, loraLoaded,
            activeLmModel, vae, onVaeChange: setVae, activeVae,
          }}
          useAiCover={useAiCover}
          onUseAiCoverChange={setUseAiCover}
          token={token}
          seed={{
            seed, randomSeed, onSeedChange: setSeed, onToggleRandomSeed: toggleRandomSeed,
            retakeEnabled, onRetakeEnabledChange: setRetakeEnabled,
          }}
          lmParams={{ activeLmModel, showLmParams, onToggleShowLmParams: () => setShowLmParams(!showLmParams) }}
          audioCodes={audioCodes}
          onAudioCodesChange={setAudioCodes}
          cotDebugValues={cotDebugValues}
          onCotDebugToggle={handleCotDebugToggle}
          t={t}
          tf={tf}
        />
        </>)}
      </div>

      {analysisTarget && token && (
        <ModalSlot>
          <AudioAnalysisDialog
            audioUrl={analysisTarget.url}
            title={analysisTarget.title}
            token={token}
            filled={{ caption: Boolean(style.trim()), lyrics: Boolean(cleanText(lyrics)), bpm: bpm > 0, keyScale: Boolean(keyScale), timeSignature: Boolean(timeSignature), duration: duration > 0 }}
            setters={{ setStyle, setLyrics, setBpm, setKeyScale, setTimeSignature, setDuration, setVocalLanguage }}
            onSaved={() => { onReferenceTracksChanged?.(); void fetchReferenceTracks(); }}
            autoOpen={analysisAuto}
            onAutoOpenChange={changeAnalysisAuto}
            onClose={() => setAnalysisTarget(null)}
          />
        </ModalSlot>
      )}

      {showAudioModal && (
        <ModalSlot>
          <AudioLibraryModal
            target={audioModalTarget}
            initialTab={audioModalTab}
            tracks={referenceTracks}
            isLoading={isLoadingTracks}
            createdSongs={createdSongs}
            userId={user?.id}
            isUploading={isUploadingModalTarget}
            isTranscribing={isTranscribingReference}
            uploadError={uploadError}
            onUpload={(file) => void uploadReferenceTrack(file)}
            onCancelTranscription={cancelTranscription}
            onDelete={deleteReferenceTrack}
            onUse={useReferenceTrack}
            onDurationKnown={recordTrackDuration}
            onClose={() => setShowAudioModal(false)}
          />
        </ModalSlot>
      )}

      {/* Footer Create Button */}
      <div className="p-4 mt-auto sticky bottom-0 bg-zinc-50/95 dark:bg-suno-panel/95 backdrop-blur-sm z-10 space-y-3">
        {/* Soft fade instead of a separator line: the cards scrolling behind the button fade out, over the width of
            the cards (16 px in from each side, like the button). */}
        <div aria-hidden="true" className="pointer-events-none absolute -top-3.5 left-4 right-4 h-3.5 rounded-t-lg bg-gradient-to-b from-transparent to-zinc-50/95 dark:to-suno-panel/95" />
        {preflightFailed && (
          <p className="text-[11px] text-amber-500 leading-snug">
            {preflightFailed === 'nothing' ? t('errPreflightFailed') : tf('warnPreflightFailed', 'OpenRouter n\'a pas répondu (clé refusée ou service indisponible) : le morceau a été généré sans paroles. Vérifie ta clé dans les réglages avancés.')}
          </p>
        )}
        {nothingToSend && (
          <p data-testid="create-nothing-to-send" className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">{nothingToSendReason}</p>
        )}
        {localPreflightFailed && (
          <p data-testid="local-preflight-failed" className="text-[11px] text-amber-500 leading-snug">
            {localPreflightFailed === 'sent'
              ? tf('warnLocalPreflightFailed', 'Le modèle local n’a pas pu écrire le style et les paroles : le morceau a été généré sans.')
              : tf('errLocalPreflightFailed', 'Le modèle local n’a pas pu développer la description : rien n’a été lancé. Réessaie, ou remplis Style ou Paroles.')}
          </p>
        )}
        {descriptionCannotBeUsed && (
          <p className={`text-[11px] leading-snug ${serverPollSeen || stopped === 'failed' ? 'text-red-500' : 'text-amber-500'}`}>{descriptionBlockReason}</p>
        )}
        {!descriptionCannotBeUsed && stopped === 'failed' && (
          <p className="text-[11px] text-red-500 leading-snug">{t(engineAbsence(stopped))}</p>
        )}
        {!descriptionCannotBeUsed && !coverModeMissingSource && isRegionSelecting && (
          <p className="text-[11px] text-amber-500 leading-snug">{t('cropFirst')}</p>
        )}
        {!descriptionCannotBeUsed && !coverModeMissingSource && !isRegionSelecting && trackModeBlock && (
          <p className="text-[11px] text-amber-500 leading-snug">{trackModeBlock}</p>
        )}
        {!descriptionCannotBeUsed && coverModeMissingSource && (
          <p className="text-[11px] text-amber-500 leading-snug">
            {tf('warnCoverNoSource', 'Sans audio chargé, Cover génère du texte-à-musique — dépose un fichier pour un vrai cover.')}
          </p>
        )}
        <button
          onClick={handleGenerate}
          title={blockGenerateReason ?? undefined}
          className={`w-full h-12 rounded-[14px] font-bold text-base flex items-center justify-center gap-2 transition-all transform active:scale-[0.98] bg-gradient-to-r from-orange-500 to-pink-600 text-white shadow-lg ${
            blockGenerateReason ? 'opacity-40 cursor-not-allowed' : 'hover:brightness-110'
          }`}
          disabled={!isAuthenticated || activeJobCount >= 10 || Boolean(blockGenerateReason)}
        >
          <Sparkles size={18} />
          <span>
            {bulkCount > 1
              ? `${t('createButton')} ${bulkCount} ${t('jobs')} (${bulkCount * batchSize} ${t('variations')})`
              : `${t('createButton')}${batchSize > 1 ? ` (${batchSize} ${t('variations')})` : ''}`
            }
          </span>
          {activeJobCount > 0 && (
            <span className={`ml-1 px-2 py-0.5 rounded-full text-xs tabular-nums ${activeJobCount >= 10 ? 'bg-red-500/30' : 'bg-white/20'}`}>
              {activeJobCount}/10
            </span>
          )}
        </button>
      </div>
    </div>
  );
};
