// The language model (LM) of the Create panel: the one chosen (lmModel, lmBackend), the one the engine has loaded
// (activeLmModel), the LMs on disk, OpenRouter instead of the local LM, and "Apply LM settings". The engine's state
// reaches it through useEngineModel's poll (syncFromEngine, setLmOnDisk).
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyLmSettings, lmOnDiskFrom, type VaeVariant } from '../services/lmSwitch';
import { llmStorage } from '../services/llm/storage';
import { fillTemplate } from '../utils/fillTemplate';
import { modelsApi } from '../services/modelsApi';

export type LmBackend = 'pt' | 'vllm';

/** What the engine's model-status says about the LM (when it is ready and connected). */
export interface EngineLmStatus {
  activeLmModel?: unknown;
  activeLmBackend?: LmBackend;
  activeVae?: unknown;
}

const isVae = (v: unknown): v is VaeVariant => v === 'official' || v === 'scragvae';

interface Options {
  t: (key: any) => string;
  tf: (key: string, fallback: string) => string;
}

export function useLmState({ t, tf }: Options) {
  const [lmBackend, setLmBackend] = useState<LmBackend>('pt');
  const [lmModel, setLmModel] = useState('');
  // Tracks the *actual* LM model loaded on the backend (server-reported, distinct
  // from `lmModel` which represents the user-selected target). Empty string means
  // no local LM is currently loaded.
  const [activeLmModel, setActiveLmModel] = useState('');
  // True after the first successful server poll: until then activeLmModel='' says nothing (useEngineModel's length
  // limit waits for it).
  const [serverPollSeen, setServerPollSeen] = useState<boolean>(false);
  // When true, user is editing LM settings — don't overwrite with server values
  const lmEditingRef = useRef(false);
  // Les LM présents sur le disque (null tant que le serveur ne l'a pas dit) et le dernier échec d'« Appliquer les réglages du LM ».
  const [lmOnDisk, setLmOnDisk] = useState<string[] | null>(null);
  const [lmApplyError, setLmApplyError] = useState<string | null>(null);
  // The audio decoder (VAE): the one chosen, and the one the engine has (server-reported, kept across restarts).
  const [vae, setVae] = useState<VaeVariant>('official');
  const [activeVae, setActiveVae] = useState<VaeVariant>('official');

  // OpenRouter (LLM provider) integration
  const [useOpenRouter, setUseOpenRouter] = useState<boolean>(() => {
    const stored = llmStorage.getUseOpenRouter();
    // Default ON when never set: in `run-no-lm.bat` the local LM is unavailable
    // so the AI buttons must route through OpenRouter to do anything at all.
    // Users on `run.bat` who want the local LM can flip the toggle off in one
    // click; the choice is then persisted.
    return stored ?? true;
  });

  // OpenRouter: persist toggle on every change. (An effect used to turn it on after the first poll when nothing was
  // stored and no local LM was loaded; it never ran: this one stores the value at mount, so "nothing stored" was
  // never true by then, and the initial value above already defaults to ON when nothing is stored.)
  useEffect(() => { llmStorage.setUseOpenRouter(useOpenRouter); }, [useOpenRouter]);

  /** The engine is ready: take its LM, unless the user is choosing another one. Only setters and a ref: stable. */
  const syncFromEngine = useCallback((data: EngineLmStatus) => {
    // Sync LM from server — unless user is actively editing settings
    if (!lmEditingRef.current) {
      if (data.activeLmModel) setLmModel(data.activeLmModel as string);
      if (data.activeLmBackend) setLmBackend(data.activeLmBackend);
      if (isVae(data.activeVae)) setVae(data.activeVae);
    }
    if (isVae(data.activeVae)) setActiveVae(data.activeVae);
    // Always track the *actual* loaded LM (independent of editing state).
    // Empty string when backend reports no LM available.
    setActiveLmModel(typeof data.activeLmModel === 'string' ? data.activeLmModel : '');
    // Mark that at least one server poll has completed successfully so the
    // default-ON toggle effect can evaluate against real server state.
    setServerPollSeen(true);
  }, []);

  /** A reused song's LM: shown, and kept against the engine's until its settings are applied. */
  const keepUntilApplied = useCallback((model?: string, backend?: LmBackend) => {
    if (!model && !backend) return;
    if (model) setLmModel(model);
    if (backend) setLmBackend(backend);
    lmEditingRef.current = true;
  }, []);

  // Extrait du bloc JSX inline d'origine (bouton "Appliquer les reglages
  // LM") lors de l'extraction de LmSettings.tsx — logique metier, transmise
  // comme simple callback. `setStatus` is the model switch status (useEngineModel), shown on the button.
  const applySettings = async ({ token, selectedModel, setStatus, onLoraLost }: {
    token: string | null;
    selectedModel: string;
    setStatus: (status: string | null) => void;
    /** The engine reload dropped the loaded LoRA and the server could not put it back: the LoRA panel must show it unloaded. */
    onLoraLost?: () => void;
  }) => {
    // With OpenRouter the local LM is not what runs: only a new VAE is applied then.
    const localLm = useOpenRouter ? '' : lmModel;
    if (!token || (!localLm && vae === activeVae)) return;
    const lmName = localLm ? `LM ${localLm.replace('acestep-5Hz-lm-', '')}` : 'VAE';
    const applying = `${tf('applyingLmSettings', 'Restarting pipeline')}...`;
    setLmApplyError(null);
    setStatus(applying);
    // Un LM absent du disque est téléchargé d'abord (avant, il ne pouvait pas être choisi depuis l'interface), puis chargé.
    const result = await applyLmSettings({
      token, selectedModel, lmModel: localLm, lmBackend, lmOnDisk,
      // Only a new VAE is sent: left out, the server keeps its own (an apply before the first poll would send the default).
      vae: vae !== activeVae ? vae : undefined,
      onProgress: (progress) => setStatus(
        progress.kind === 'applying' ? applying
          : progress.percent !== undefined ? `⬇ ${progress.percent}%`
          : fillTemplate(t('downloadingModelNamed'), { name: lmName }),
      ),
    });
    setStatus('');
    if (!('stage' in result)) {
      lmEditingRef.current = false; // re-sync from server on next poll
      if (result.loraLost) onLoraLost?.();
    } else {
      setLmApplyError(result.stage === 'download'
        ? fillTemplate(t('lmDownloadFailed'), { name: lmName })
        : fillTemplate(t('modelSwitchFailed'), { name: lmName, reason: result.reason }));
      setTimeout(() => setLmApplyError(null), 15000);
    }
    modelsApi.list().then(d => { const lm = lmOnDiskFrom(d.lm_models); if (lm) setLmOnDisk(lm); }).catch(() => {});
  };

  return {
    lmBackend, setLmBackend, lmModel, setLmModel, activeLmModel, serverPollSeen, lmEditingRef, lmOnDisk, setLmOnDisk,
    lmApplyError, useOpenRouter, setUseOpenRouter, syncFromEngine, keepUntilApplied, applySettings, vae, setVae, activeVae,
  };
}

export type LmState = ReturnType<typeof useLmState>;
