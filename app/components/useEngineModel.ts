// The engine as the Create panel sees it: the model shown (selectedModel), the model being switched to, the engine's
// state (polled every 2 s), the models it offers, and the longest song it accepts. The poll also passes on what it
// learns about the language model (useLmState: syncFromEngine, setLmOnDisk).
//
// Choosing a model brings its settings (steps, guidance, shift...): that action, `selectModel`, belongs to the panel,
// which holds the settings. The poll and refreshModels call it through a ref when the engine runs another model than
// the one shown.
import { useCallback, useEffect, useRef, useState } from 'react';
import { lmOnDiskFrom } from '../services/lmSwitch';
import { watchEngineLimits, pickMaxDuration } from '../services/engineLimits';
import type { FetchedModel, ModelLoadingState } from './ModelMenu';
import type { LmState } from './useLmState';
import { useI18n } from '../context/I18nContext';
import { DEFAULT_DIT_MODEL } from '../shared/models';
import { getModelDisplayName } from '../utils/modelNames';
import { watchEngine } from '../services/engineStatus';
import { isStillChosen } from '../services/modelChoice';

/** A reading of the models list without an answer after this long is given up. */
const MODELS_TIMEOUT_MS = 8000;
/** The models list is read again at least this often while the engine's state does not change. */
const MODELS_EVERY_MS = 30000;

type SelectModel = (model: string, options?: { keepSettings?: boolean }) => void;

interface Options {
  lm: Pick<LmState, 'syncFromEngine' | 'setLmOnDisk' | 'activeLmModel' | 'serverPollSeen'>;
  /** The panel's selectModel; read at each call, so it may change from one render to the next. */
  selectModel: SelectModel;
  isGenerating: boolean;
}

export function useEngineModel({ lm, selectModel, isGenerating }: Options) {
  // Model selection
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    return localStorage.getItem('ace-model') || DEFAULT_DIT_MODEL;
  });
  const selectedModelRef = useRef(selectedModel);
  selectedModelRef.current = selectedModel;
  // The poll and refreshModels run from closures made once: they read the current model and action through refs.
  const selectModelRef = useRef<SelectModel>(selectModel);
  selectModelRef.current = selectModel;
  const lmRef = useRef(lm);
  lmRef.current = lm;
  const [modelSwitchStatus, setModelSwitchStatus] = useState<string | null>(null);
  const [modelLoadingState, setModelLoadingState] = useState<ModelLoadingState>({ state: 'ready', model: '', connected: false, backendDown: true });
  // Mirrors modelSwitchStatus so the poll interval below (set up once with
  // an empty dependency array) always reads the live value instead of the
  // `null` it would otherwise capture forever in its closure.
  const modelSwitchStatusRef = useRef(modelSwitchStatus);
  useEffect(() => { modelSwitchStatusRef.current = modelSwitchStatus; }, [modelSwitchStatus]);
  // Available models fetched from backend
  const [fetchedModels, setFetchedModels] = useState<FetchedModel[]>([]);

  // The engine's state, every 2 s (services/engineStatus.ts). The models list only changes with that state (or a download,
  // which reads it itself): it is read when the state changes, and at most every MODELS_EVERY_MS otherwise, not each time.
  useEffect(() => {
    let readingModels = false;
    let lastModelsKey = '';
    let lastModelsAt = 0;
    const readModels = async (modelsKey: string) => {
      readingModels = true;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), MODELS_TIMEOUT_MS);
      try {
        const modelsRes = await fetch('/api/generate/models', { signal: controller.signal });
        if (modelsRes.ok) {
          const modelsData = await modelsRes.json();
          if (modelsData.models) setFetchedModels(modelsData.models);
          { const onDisk = lmOnDiskFrom(modelsData.lm_models); if (onDisk) lmRef.current.setLmOnDisk(onDisk); }
          lastModelsKey = modelsKey;
          lastModelsAt = Date.now();
        }
      } catch {
        // No answer in time (the server scanning a slow disk): the list is kept as it was, and asked again next time
      } finally {
        clearTimeout(timer);
        readingModels = false;
      }
    };
    return watchEngine((data) => {
      if (!data) {
        setModelLoadingState(prev => ({ ...prev, connected: false, backendDown: true }));
        return;
      }
      setModelLoadingState({ ...data, backendDown: false });
      // Sync selectedModel with real active model (only when ready + connected)
      // Don't override during model switch (user already selected the target).
      // Read from the ref (always current), NOT the `modelSwitchStatus` state —
      // this effect only runs once ([] deps), so the state would otherwise stay
      // stuck at its initial `null` value forever and this guard would never work.
      if (data.state === 'ready' && data.activeModel && data.connected && !modelSwitchStatusRef.current) {
        // The engine runs another model than the one shown (at start, or switched elsewhere): show it, with its settings.
        if (selectedModelRef.current !== data.activeModel) {
          localStorage.setItem('ace-model', data.activeModel);
          selectModelRef.current(data.activeModel);
        }
        lmRef.current.syncFromEngine(data);
      }
      // During loading, show the target model
      if (data.state === 'loading' && data.model && data.model !== selectedModelRef.current) {
        selectModelRef.current(data.model);
      }
      const modelsKey = [data.state, data.model, data.activeModel, data.activeLmModel, data.connected].join('|');
      if (!readingModels && (modelsKey !== lastModelsKey || Date.now() - lastModelsAt >= MODELS_EVERY_MS)) void readModels(modelsKey);
    });
  }, []);

  const refreshModels = useCallback(async () => {
    try {
      const modelsRes = await fetch('/api/generate/models');
      if (modelsRes.ok) {
        const data = await modelsRes.json();
        const models = data.models || [];
        { const onDisk = lmOnDiskFrom(data.lm_models); if (onDisk) lmRef.current.setLmOnDisk(onDisk); }
        if (models.length > 0) {
          setFetchedModels(models);
          // Sync to the backend's active model, unless a download or a switch is under way (its model is the one shown)
          const active = models.find((m: any) => m.is_active);
          if (active && active.name !== selectedModelRef.current && !modelSwitchStatusRef.current) {
            localStorage.setItem('ace-model', active.name);
            selectModelRef.current(active.name);
          }
        }
      }
    } catch {
      // ignore - will use fallback model list
    }
  }, []);

  useEffect(() => { void refreshModels(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the list is read once at start; later reads are asked for

  // A download from the model menu runs on the server, past this panel (left for another tab, or the page reloaded): when
  // the panel opens, it asks whether one is under way, shows it with how far it is (the menu stays closed meanwhile),
  // and asks again every 2 s until it ends. The model being downloaded stays the one shown if this page picked it.
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    let showing = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    const check = async () => {
      try {
        const res = await fetch('/api/generate/download-status');
        if (!res.ok || stopped) return;
        const { downloads } = await res.json() as { downloads?: Array<{ model: string; percent: number | null }> };
        const job = downloads?.[0];
        if (job) {
          const text = tRef.current('downloadingModelNamed').replace('{{name}}', () => getModelDisplayName(job.model));
          const status = job.percent === null ? text : `${text} ${job.percent}%`;
          modelSwitchStatusRef.current = status;
          setModelSwitchStatus(status);
          if (!showing && isStillChosen(job.model) && selectedModelRef.current !== job.model) {
            localStorage.setItem('ace-model', job.model);
            selectModelRef.current(job.model);
          }
          showing = true;
          if (!timer) timer = setInterval(() => { void check(); }, 2000);
        } else {
          if (timer) clearInterval(timer);
          timer = null;
          if (showing) {
            showing = false;
            modelSwitchStatusRef.current = null;
            setModelSwitchStatus(null);
            void refreshModels();
          }
        }
      } catch {
        // Server unreachable: the engine poll says so; asked again at the next check, if one is set
      }
    };
    void check();
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- one download watch per page; it reads the changing values through refs

  // Re-fetch models after generation completes to update active model
  const prevIsGeneratingRef = useRef(isGenerating);
  useEffect(() => {
    if (prevIsGeneratingRef.current && !isGenerating) {
      void refreshModels();
    }
    prevIsGeneratingRef.current = isGenerating;
  }, [isGenerating, refreshModels]);

  // The longest song depends on the machine (its GPU memory, and the language model): the server reads it from the
  // engine, which may still be starting. 240 s is only what the slider allows until the engine has answered.
  const [maxDurationWithLm, setMaxDurationWithLm] = useState(240);
  const [maxDurationWithoutLm, setMaxDurationWithoutLm] = useState(240);
  useEffect(() => watchEngineLimits(
    () => fetch('/api/generate/limits'),
    ({ withLm, withoutLm }) => {
      setMaxDurationWithLm(withLm);
      setMaxDurationWithoutLm(withoutLm);
    },
  ), []);
  // The limit follows the language model being loaded in the engine (activeLmModel, polled), not the thinking switch.
  const activeMaxDuration = pickMaxDuration(
    { withLm: maxDurationWithLm, withoutLm: maxDurationWithoutLm },
    lm.serverPollSeen ? !!lm.activeLmModel : null,
  );

  return {
    selectedModel, setSelectedModel, modelSwitchStatus, setModelSwitchStatus, modelLoadingState, fetchedModels,
    setFetchedModels, refreshModels, maxDurationWithLm, maxDurationWithoutLm, activeMaxDuration,
  };
}
