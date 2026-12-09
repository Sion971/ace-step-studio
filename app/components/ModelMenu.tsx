import React, { useState, useEffect, useRef, useMemo } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import { getModelDisplayName, MODEL_INFO } from '../utils/modelNames';
import { fillTemplate } from '../utils/fillTemplate';
import { formatGb, needsMoreVram, splitByVram } from '../utils/modelFit';

export interface FetchedModel {
  name: string;
  is_active: boolean;
  is_preloaded: boolean;
}

export interface ModelLoadingState {
  state: string;
  model: string;
  connected?: boolean;
  activeModel?: string;
  backendDown?: boolean;
}

interface ModelMenuProps {
  /** Modèle actuellement sélectionné dans l'UI. */
  selectedModel: string;
  /** A model was chosen: the parent selects it and, unless `keepSettings`, applies that model's settings (steps,
   *  guidance, shift, DCW, sampler). Reuse keeps the song's own settings. */
  selectModel: (id: string, options?: { keepSettings?: boolean }) => void;
  /** Alimenté par le polling du parent (état du pipeline Gradio). */
  modelLoadingState: ModelLoadingState;
  /** Liste renvoyée par /api/generate/models. */
  fetchedModels: FetchedModel[];
  /** Le parent la remplit aussi au démarrage — le setter reste partagé. */
  setFetchedModels: (models: FetchedModel[]) => void;
  /** Affiché par le panneau LM du parent pendant un téléchargement ou une bascule. */
  /** What is under way (a download or a load), shown beside the menu; null when nothing is. */
  modelSwitchStatus: string | null;
  setModelSwitchStatus: (status: string | null) => void;
  token: string | null;
  lmModel: string;
  lmBackend: string;
  /** Remis à false après une bascule réussie, pour resynchroniser depuis le serveur. */
  lmEditingRef: React.MutableRefObject<boolean>;
  /** A model to load as if picked in the menu (Reuse of a song made with another model, which keeps its settings). */
  requestedModel?: { model: string; keepSettings?: boolean } | null;
  /** Called as soon as the request is taken, so it runs once. */
  onRequestHandled?: () => void;
}

/** Ordre d'affichage préféré ; sert aussi de repli si le backend est injoignable. */
const FIXED_ORDER = [
  'acestep-v15-xl-turbo',
  'acestep-v15-xl-base',
  'acestep-v15-xl-sft',
  // Sans le prefixe "marcorez8/" : le vrai nom de dossier sur le disque
  // (download_model.sh) et l'alias interne d'ACE-Step-1.5 lui-meme
  // (confirme via son propre journal de telechargement automatique)
  // n'ont jamais ce prefixe. Le garder ici creait un doublon dans le
  // menu — le meme modele apparaissant deux fois avec des tailles
  // differentes (l'une reelle, l'autre une estimation figee), le
  // rapprochement par egalite de chaine echouant silencieusement entre
  // les deux formes.
  'acestep-v15-xl-turbo-bf16',
  'acestep-v15-xl-base-bf16',
  'acestep-v15-xl-merge-sft-turbo',
  'acestep-v15-xl-merge-base-turbo30',
  // 2B : plus légers ; le menu ne les montre en premier que si la carte ne peut pas faire tourner les XL.
  'acestep-v15-turbo',
  'acestep-v15-sft',
  'acestep-v15-base',
  'acestep-v15-merge-base-turbo30',
];

/** Models made on the disk (merge-dit.py), never downloaded: ordered above when the server lists them, but not offered without it. */
const MADE_ON_DISK = new Set(['acestep-v15-xl-merge-sft-turbo']);

/**
 * En-tête du panneau Créer : voyant d'état du pipeline et menu de sélection
 * du modèle DiT (téléchargement à la demande, bascule côté Gradio).
 */
export const ModelMenu: React.FC<ModelMenuProps> = ({
  selectedModel,
  selectModel,
  modelLoadingState,
  fetchedModels,
  setFetchedModels,
  modelSwitchStatus,
  setModelSwitchStatus,
  token,
  lmModel,
  lmBackend,
  lmEditingRef,
  requestedModel,
  onRequestHandled,
}) => {
  const { t } = useI18n();
  const [showModelMenu, setShowModelMenu] = useState(false);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  /** Dernier échec de téléchargement ou de bascule, montré quelques secondes : ces échecs étaient silencieux. */
  const [switchError, setSwitchError] = useState<string | null>(null);
  const errorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (errorTimer.current) clearTimeout(errorTimer.current); }, []);
  const reportFailure = (message: string) => {
    setSwitchError(message);
    if (errorTimer.current) clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setSwitchError(null), 15000);
  };
  /** Mémoire de la carte graphique en Go ; null tant qu'elle est inconnue (alors rien n'est masqué). */
  const [vramGb, setVramGb] = useState<number | null>(null);
  const [showAllModels, setShowAllModels] = useState(false);

  const availableModels = useMemo(() => {
    if (fetchedModels.length > 0) {
      const ordered = FIXED_ORDER.filter(id => fetchedModels.some(m => m.name === id));
      // Modèles du serveur absents de l'ordre fixe (personnalisés, convertis, fusionnés)
      for (const m of fetchedModels) {
        if (!ordered.includes(m.name)) ordered.push(m.name);
      }
      return ordered.map(id => ({ id, name: id }));
    }
    return FIXED_ORDER.filter(id => !MADE_ON_DISK.has(id)).map(id => ({ id, name: id }));
  }, [fetchedModels]);

  // Lue au montage, puis à chaque ouverture du menu tant qu'elle manque (le serveur peut démarrer après la page).
  useEffect(() => {
    if (vramGb !== null) return;
    let cancelled = false;
    fetch('/api/generate/system-info')
      .then(r => (r.ok ? r.json() : null))
      .then(info => {
        if (!cancelled && info && typeof info.vram_total === 'number' && Number.isFinite(info.vram_total) && info.vram_total > 0) setVramGb(info.vram_total);
      })
      .catch(() => { /* inconnue : rien n'est masqué */ });
    return () => { cancelled = true; };
  }, [showModelMenu, vramGb]);

  // Un modèle trop lourd pour la carte est replié derrière un lien, sauf s'il est déjà choisi, chargé ou sur le disque.
  const { fitting, tooBig } = useMemo(() => splitByVram(
    availableModels,
    vramGb,
    id => id === selectedModel || fetchedModels.some(m => m.name === id && (m.is_active || m.is_preloaded)),
  ), [availableModels, vramGb, selectedModel, fetchedModels]);
  const listedModels = showAllModels ? availableModels : fitting;

  // Fermeture au clic extérieur
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(event.target as Node)) {
        setShowModelMenu(false);
      }
    };

    if (showModelMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showModelMenu]);

  const handleSelect = async (modelId: string, keepSettings = false) => {
    if (modelId === selectedModel) {
      setShowModelMenu(false);
      return;
    }
    const prevModel = selectedModel;
    setSwitchError(null);
    selectModel(modelId, { keepSettings });
    localStorage.setItem('ace-model', modelId);
    setShowModelMenu(false);

    if (modelId === prevModel || !token) return;

    const modelInfo = fetchedModels.find(m => m.name === modelId);

    // Téléchargement si le modèle n'est pas sur le disque
    if (modelInfo && !modelInfo.is_preloaded) {
      const downloading = t('downloadingModelNamed').replace('{{name}}', () => getModelDisplayName(modelId));
      setModelSwitchStatus(downloading);
      try {
        const dlRes = await fetch(`/api/generate/download-model?model=${encodeURIComponent(modelId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const reader = dlRes.body?.getReader();
        if (reader) {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const text = new TextDecoder().decode(value);
            if (text.includes('"done"')) break;
            if (text.includes('"error"')) {
              setModelSwitchStatus(null);
              reportFailure(fillTemplate(t('modelDownloadFailed'), { name: getModelDisplayName(modelId) }));
              return;
            }
            const pctMatch = text.match(/(\d+)%/);
            if (pctMatch) setModelSwitchStatus(`${downloading} ${pctMatch[1]}%`);
          }
        }
        setModelSwitchStatus(null);
        fetch('/api/generate/models').then(r => r.json()).then(d => {
          if (d.models) setFetchedModels(d.models);
        });
      } catch {
        setModelSwitchStatus(null);
        reportFailure(fillTemplate(t('modelDownloadFailed'), { name: getModelDisplayName(modelId) }));
        return;
      }
    }

    // Bascule de Gradio vers le nouveau modèle
    if (!modelInfo?.is_active) {
      setModelSwitchStatus(t('loadingModelNamed').replace('{{name}}', () => getModelDisplayName(modelId)));
      try {
        const switchRes = await fetch('/api/generate/switch-model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ model: modelId, lmModel, lmBackend }),
        });
        const switchData = await switchRes.json().catch(() => ({} as { success?: boolean; error?: string }));
        if (switchData.success) {
          lmEditingRef.current = false;
          fetch('/api/generate/models').then(r => r.json()).then(d => {
            if (d.models) setFetchedModels(d.models);
          });
        } else {
          // Le serveur répond 500 « Model switch failed: … » quand le moteur refuse : l'échec était ignoré, et rien n'expliquait pourquoi le modèle ne se chargeait pas.
          reportFailure(fillTemplate(t('modelSwitchFailed'), { name: getModelDisplayName(modelId), reason: switchData.error || `HTTP ${switchRes.status}` }));
        }
      } catch (err) {
        reportFailure(fillTemplate(t('modelSwitchFailed'), { name: getModelDisplayName(modelId), reason: err instanceof Error ? err.message : String(err) }));
      }
      setModelSwitchStatus(null);
    }
  };

  // The same road as a pick in the menu: download if needed, then load, with the same status and errors.
  useEffect(() => {
    if (!requestedModel) return;
    onRequestHandled?.();
    void handleSelect(requestedModel.model, requestedModel.keepSettings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedModel]);

  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <div className={`w-2 h-2 rounded-full ${
          modelLoadingState.state === 'loading' || modelLoadingState.state === 'unloading' ? 'bg-orange-400 animate-pulse' :
          modelLoadingState.backendDown ? 'bg-red-500' :
          modelLoadingState.connected ? 'bg-green-500' :
          'bg-yellow-500 animate-pulse'
        }`}></div>
        <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
          {modelLoadingState.backendDown ? t('backendOff') || 'Backend off' :
           modelLoadingState.state === 'loading' ? t('modelLoading') || 'Loading model...' :
           modelLoadingState.state === 'unloading' ? t('modelUnloading') || 'Unloading...' :
           modelLoadingState.connected ? 'ACE-Step v1.5' :
           t('gradioStarting') || 'Gradio starting...'}
        </span>
      </div>

      <div className="relative" ref={modelMenuRef}>
        <button
          onClick={() => setShowModelMenu(!showModelMenu)}
          className="bg-zinc-200 dark:bg-black/40 border border-zinc-300 dark:border-white/5 rounded-md px-3 py-1.5 text-[11px] font-medium text-zinc-900 dark:text-white hover:bg-zinc-300 dark:hover:bg-black/50 transition-colors flex items-center gap-2 whitespace-nowrap"
          disabled={availableModels.length === 0 || !!modelSwitchStatus}
        >
          {modelLoadingState.state === 'loading' ? (
            <><span className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse"></span> {getModelDisplayName(modelLoadingState.model)}...</>
          ) : modelLoadingState.state === 'unloading' ? (
            <><span className="w-1.5 h-1.5 rounded-full bg-orange-400 animate-pulse"></span> {t('modelUnloading') || 'Unloading...'}</>
          ) : (
            <><span className="w-1.5 h-1.5 rounded-full bg-green-500"></span> {getModelDisplayName(selectedModel)}</>
          )}
          <ChevronDown size={10} className="text-zinc-600 dark:text-zinc-400" />
        </button>
        {modelSwitchStatus && !switchError && (
          <p
            role="status"
            data-testid="model-switch-status"
            className="absolute right-0 top-full mt-1 z-40 w-72 flex items-center gap-2 rounded-md border border-zinc-300 bg-white p-2 text-[11px] text-zinc-700 shadow-lg dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300"
          >
            <Loader2 size={12} className="shrink-0 animate-spin text-pink-500" aria-hidden="true" />
            <span>{modelSwitchStatus}</span>
          </p>
        )}
        {switchError && (
          <p
            role="alert"
            data-testid="model-switch-error"
            className="absolute right-0 top-full mt-1 z-40 w-72 rounded-md border border-red-300 bg-red-50 p-2 text-[11px] text-red-700 shadow-lg dark:border-red-500/40 dark:bg-red-950 dark:text-red-300"
          >
            {switchError}
          </p>
        )}

        {showModelMenu && availableModels.length > 0 && (
          <div className="absolute top-full right-0 mt-1 w-72 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-xl shadow-2xl z-50 overflow-hidden">
            <div className="max-h-96 overflow-y-auto custom-scrollbar">
              {listedModels.map(model => (
                <button
                  key={model.id}
                  data-testid={`model-option-${model.id}`}
                  onClick={() => handleSelect(model.id)}
                  className={`w-full px-4 py-3 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors border-b border-zinc-100 dark:border-zinc-800 last:border-b-0 ${
                    selectedModel === model.id ? 'bg-zinc-50 dark:bg-zinc-800/50' : needsMoreVram(model.id, vramGb) ? 'opacity-60' : ''
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-zinc-900 dark:text-white">
                        {getModelDisplayName(model.id)}
                      </span>
                      {modelLoadingState.model === model.id && modelLoadingState.state === 'loading' ? (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-400 animate-pulse">
                          {t('modelLoadingBadge') || 'loading...'}
                        </span>
                      ) : modelLoadingState.model === model.id && modelLoadingState.state === 'unloading' ? (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 animate-pulse">
                          {t('modelUnloadingBadge') || 'unloading...'}
                        </span>
                      ) : fetchedModels.find(m => m.name === model.id)?.is_active ? (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400">
                          {t('modelInMemory') || 'in memory'}
                        </span>
                      ) : fetchedModels.find(m => m.name === model.id)?.is_preloaded ? (
                        <span className="px-1.5 py-0.5 rounded text-[9px] text-zinc-500 dark:text-zinc-500">
                          {t('modelDownloaded') || 'downloaded'}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[9px] text-zinc-600 dark:text-zinc-600">
                          {t('modelNotDownloaded') || 'not downloaded'}
                        </span>
                      )}
                    </div>
                    {selectedModel === model.id && (
                      <div className="w-4 h-4 rounded-full bg-pink-500 flex items-center justify-center">
                        <svg className="w-3 h-3 text-white" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                        </svg>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {MODEL_INFO[model.id]
                        ? `${MODEL_INFO[model.id].size} · ${MODEL_INFO[model.id].steps} ${t('steps') || 'steps'} · ${t(MODEL_INFO[model.id].descKey) || MODEL_INFO[model.id].descFallback}`
                        : model.id}
                    </p>
                    {(fetchedModels.find(m => m.name === model.id) as any)?.is_custom && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400">
                        {t('modelCustom')}
                      </span>
                    )}
                  </div>
                  {vramGb !== null && needsMoreVram(model.id, vramGb) && (
                    <p data-testid={`model-vram-note-${model.id}`} className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                      {fillTemplate(t('modelNeedsVram'), { need: MODEL_INFO[model.id].vramMin, have: formatGb(vramGb) })}
                    </p>
                  )}
                </button>
              ))}
            </div>
            {tooBig.length > 0 && (
              <button
                type="button"
                data-testid="model-menu-toggle-more"
                onClick={() => setShowAllModels(show => !show)}
                className="w-full px-4 py-2 text-left text-xs font-medium text-pink-600 dark:text-pink-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors border-t border-zinc-100 dark:border-zinc-800"
              >
                {showAllModels ? t('modelHideMoreVram') : fillTemplate(t('modelShowMoreVram'), { count: tooBig.length })}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
