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
    return localStorage.getItem('ace-model') || 'acestep-v15-xl-turbo-bf16';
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

  // Poll model loading status every 2s
  useEffect(() => {
    const poll = setInterval(async () => {
      try {
        const res = await fetch('/api/generate/model-status');
        if (res.ok) {
          const data = await res.json();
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
          // Refresh models list
          const modelsRes = await fetch('/api/generate/models');
          if (modelsRes.ok) {
            const modelsData = await modelsRes.json();
            if (modelsData.models) setFetchedModels(modelsData.models);
            { const onDisk = lmOnDiskFrom(modelsData.lm_models); if (onDisk) lmRef.current.setLmOnDisk(onDisk); }
          }
        }
      } catch {
        // Backend not reachable
        setModelLoadingState(prev => ({ ...prev, connected: false, backendDown: true }));
      }
    }, 2000);
    return () => clearInterval(poll);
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
          // Always sync to the backend's active model
          const active = models.find((m: any) => m.is_active);
          if (active && active.name !== selectedModelRef.current) {
            localStorage.setItem('ace-model', active.name);
            selectModelRef.current(active.name);
          }
        }
      }
    } catch {
      // ignore - will use fallback model list
    }
  }, []);

  useEffect(() => { void refreshModels(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
