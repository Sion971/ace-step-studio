/* ============================================================================
 * TrainTab.tsx — onglet « Entraîner le LoRA »
 *
 * Stratégie A : l'entraînement est délégué au CLI Side-Step (`train.py fixed`)
 * lancé par Express, plus au serveur Gradio.
 *
 * Conséquence sur le flux :
 *   AVANT  POST /start bloquant → timeout HTTP passé quelques minutes
 *   APRÈS  POST /start rend la main tout de suite, puis polling sur /status
 *
 * Prérequis : api.ts doit exposer trainingStatus() et restartPipeline()
 * (voir les instructions en bas de training-routes.ts).
 * ==========================================================================*/

import { diskFullText } from '../../utils/diskFull';
import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { FolderOpen, Play, Square, Pause, RotateCw, Copy, Check } from 'lucide-react';
import { trainingApi } from '../../services/api';
import { Section, FieldRow, ParamSlider } from './TrainingUIComponents';
import { watchEngine } from '../../services/engineStatus';
import { fillTemplate } from '../../utils/fillTemplate';
import { markLogLines } from './logLines';
import { initialTensorFolder, rememberedTensorFolder, rememberTensorFolder } from './tensorFolder';
import { DEFAULT_OUTPUT_FOLDER, rememberedSettings, rememberSettings, withRemembered } from './trainingSettings';
import {
  ATTENTION_TYPES, DEFAULT_PRESET_VALUES, SCHEDULER_TYPES, TRAINING_PRESETS, findPreset, presetForVram, smallCardByDefault, type PresetValues,
} from '../../services/training-presets';
import type { TranslationKey } from '../../i18n/translations';
import { copyText } from '../../utils/copyText';
import { studioApi } from '../../services/studioApi';

/* ----------------------------------------------------------------------------
 * 1. TYPES
 * -------------------------------------------------------------------------*/

type PipelineStepKey = 'upload' | 'edit' | 'save' | 'preprocess' | 'train' | 'export';

type TrainingState = 'idle' | 'starting' | 'running' | 'paused' | 'completed' | 'error' | 'stopped';

interface TrainingStatus {
  state: TrainingState;
  message: string;
  pid: number | null;
  epoch: number;
  totalEpochs: number;
  loss: number | null;
  bestLoss: number | null;
  lastEpochSec: number | null;
  etaSec: number | null;
  lastCheckpoint: string | null;
  /** Checkpoint an unfinished training can go on from; null while one runs. */
  resumeFrom?: string | null;
  trainableParams: number | null;
  elapsedSec: number | null;
  metrics: { epoch: number; loss: number }[];
  log: string;
  lastError: string | null;
  outputPath: string | null;
  /** A pause was asked: the run stops after the current epoch, with a checkpoint. */
  pauseRequested?: boolean;
  stopping?: boolean;
}

interface TrainTabProps {
  token: string | null;
  t: (key: TranslationKey) => string;
  markStep: (step: PipelineStepKey) => void;
}

/* ----------------------------------------------------------------------------
 * 2. CONSTANTES
 * -------------------------------------------------------------------------*/

const POLL_INTERVAL_MS = 1500;

/** State of the Gradio engine as the server sees it ('ready', 'stopped', 'starting'...), null if unknown. */
async function fetchEngineState(): Promise<string | null> {
  try {
    const body = await studioApi.pipelineStatus();
    return typeof body?.state === 'string' ? body.state : null;
  } catch {
    return null;
  }
}

const MODEL_VARIANTS = ['base', 'sft', 'turbo', 'xl_base', 'xl_sft', 'xl_turbo'];
const OPTIMIZERS = ['adamw8bit', 'adamw', 'adafactor', 'prodigy'];
const PRODIGY_RATE = 1;
const PRECISIONS = ['bf16', 'fp16', 'fp32', 'auto'];
const DEFAULT_PRESET = 'default';

const ACTIVE_STATES: TrainingState[] = ['starting', 'running'];

const INPUT_CLASS =
  'bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 ' +
  'rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200';

/* ----------------------------------------------------------------------------
 * 3. HELPERS
 * -------------------------------------------------------------------------*/

const formatDuration = (sec: number | null): string => {
  if (sec == null || !Number.isFinite(sec)) return '--';
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
};

/* ----------------------------------------------------------------------------
 * 4. SOUS-COMPOSANT — courbe de loss
 * -------------------------------------------------------------------------*/

const LossChart: React.FC<{ points: { epoch: number; loss: number }[]; ariaLabel: string }> = ({ points, ariaLabel }) => {
  const svg = useMemo(() => {
    if (points.length < 2) return null;

    const width = 280;
    const height = 100;
    const pad = 6;

    const xs = points.map(p => p.epoch);
    const ys = points.map(p => p.loss);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const rangeX = maxX - minX || 1;
    const rangeY = maxY - minY || 1;

    const poly = points
      .map(p => {
        const x = pad + ((p.epoch - minX) / rangeX) * (width - 2 * pad);
        const y = pad + (1 - (p.loss - minY) / rangeY) * (height - 2 * pad);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

    return { width, height, pad, poly, minX, maxX, minY, maxY };
  }, [points]);

  if (!svg) return null;

  return (
    <svg
      viewBox={`0 0 ${svg.width} ${svg.height}`}
      className="w-full"
      role="img"
      aria-label={ariaLabel}
    >
      <polyline
        points={svg.poly}
        fill="none"
        stroke="rgb(236 72 153)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <text x={svg.pad} y={svg.height - 2} fontSize="8" fill="rgb(113 113 122)" fontFamily="monospace">
        {svg.minX}
      </text>
      <text x={svg.width - svg.pad} y={svg.height - 2} fontSize="8" fill="rgb(113 113 122)"
            fontFamily="monospace" textAnchor="end">
        {svg.maxX}
      </text>
      <text x={svg.pad} y={10} fontSize="8" fill="rgb(113 113 122)" fontFamily="monospace">
        {svg.maxY.toFixed(3)}
      </text>
    </svg>
  );
};

/* ----------------------------------------------------------------------------
 * 5. COMPOSANT PRINCIPAL
 * -------------------------------------------------------------------------*/

export const TrainTab: React.FC<TrainTabProps> = ({ token, t, markStep }) => {

  /* -- 5.1 Paramètres ----------------------------------------------------- */
  const [kept] = useState(rememberedSettings); // from an earlier visit of the tab
  const [params, setParams] = useState(() => withRemembered({
    // Données / modèle
    checkpointDir: './checkpoints',
    modelVariant: 'base',
    tensorDir: initialTensorFolder(),
    outputDir: DEFAULT_OUTPUT_FOLDER,

    // Adaptateur
    adapterType: 'lora' as 'lora' | 'lokr',
    rank: 16,
    alpha: 32,
    dropout: 0.1,
    attentionType: 'both',

    // Entraînement
    learningRate: 0.0001,
    batchSize: 1,
    gradientAccumulation: 4,
    epochs: 100,
    seed: 42,
    saveEvery: 10,
    resumeCheckpoint: '',
    warmupSteps: DEFAULT_PRESET_VALUES.warmupSteps,
    schedulerType: DEFAULT_PRESET_VALUES.schedulerType,
    cfgRatio: DEFAULT_PRESET_VALUES.cfgRatio,

    // Mémoire
    precision: 'bf16',
    optimizerType: 'adamw8bit',
    gradientCheckpointing: true,
    offloadEncoder: true,
    streamBlocks: false,
    numWorkers: 0,

    // Le serveur Gradio garde le DiT résident (~6,8 Go). Sur une carte 8 Go
    // l'entraînement ne passe pas sans l'arrêter.
    freeVram: true,
  }, kept));

  // Préréglage : choisi tout seul selon la mémoire de la carte, tant que l'utilisateur n'a rien touché.
  const [presetId, setPresetId] = useState<string>(kept?.presetId ?? DEFAULT_PRESET);
  const [detectedVram, setDetectedVram] = useState<number | null>(null);
  const touchedRef = useRef(kept !== null);

  const set = useCallback(<K extends keyof typeof params>(key: K, value: typeof params[K]) => {
    touchedRef.current = true;
    setParams(p => ({ ...p, [key]: value }));
  }, []);

  /** Prodigy takes a rate of 1 and finds the real one; with that of the others it learns next to nothing, and they are ruined by 1. */
  const rateBeforeProdigyRef = useRef(kept?.rateBeforeProdigy ?? DEFAULT_PRESET_VALUES.learningRate);
  // What the user chose or started with, not what the tab proposes for the card.
  const remember = useCallback(() => {
    if (touchedRef.current) rememberSettings({ params, presetId, rateBeforeProdigy: rateBeforeProdigyRef.current });
  }, [params, presetId]);
  useEffect(remember, [remember]);
  const setOptimizer = (optimizerType: string) => {
    touchedRef.current = true;
    if (optimizerType === 'prodigy' && params.optimizerType !== 'prodigy') rateBeforeProdigyRef.current = params.learningRate;
    setParams(p => ({
      ...p, optimizerType,
      learningRate: optimizerType === 'prodigy' ? PRODIGY_RATE
        : p.optimizerType === 'prodigy' && p.learningRate === PRODIGY_RATE ? rateBeforeProdigyRef.current : p.learningRate,
    }));
  };

  const applyPreset = useCallback((id: string) => {
    const values: Partial<PresetValues> | undefined = id === DEFAULT_PRESET ? DEFAULT_PRESET_VALUES : findPreset(id)?.values;
    if (!values) return;
    setParams(p => {
      const next = { ...p, ...values };
      if (next.optimizerType !== 'prodigy') return next;
      rateBeforeProdigyRef.current = next.learningRate;
      return { ...next, learningRate: PRODIGY_RATE };
    });
    setPresetId(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const body = await studioApi.pipelineStatus();
        const profile = body?.download?.profile;
        if (cancelled || !profile) return;
        if (typeof profile.vramGiB === 'number') setDetectedVram(profile.vramGiB);
        const id = presetForVram(profile.vramGiB, profile.mode);
        if (id && !touchedRef.current) applyPreset(id);
        // Under 12 GB the small-card mode is ticked to start with (the user can still untick it).
        if (!touchedRef.current && smallCardByDefault(profile.vramGiB, profile.mode)) {
          setParams(p => (p.streamBlocks ? p : { ...p, streamBlocks: true }));
        }
      } catch {
        /* serveur indisponible : on garde les valeurs du Studio */
      }
    })();
    return () => { cancelled = true; };
  }, [applyPreset]);

  // The model of the training is the one the engine has loaded now (the tensors were prepared with it).
  // Kept when the engine is stopped for the training; unknown until the engine has answered once.
  const [activeModel, setActiveModel] = useState<string | null>(null);
  useEffect(() => watchEngine((status) => {
    if (status?.connected && status.state === 'ready' && status.activeModel) setActiveModel(status.activeModel);
  }, { now: true }), []);
  useEffect(() => {
    if (activeModel) setParams(p => (p.modelVariant === activeModel ? p : { ...p, modelVariant: activeModel }));
  }, [activeModel]);

  const activePreset = presetId === DEFAULT_PRESET ? undefined : findPreset(presetId);
  const presetModified = activePreset
    ? (Object.keys(activePreset.values) as (keyof PresetValues)[]).some(k => params[k] !== activePreset.values[k])
    : false;

  /* -- 5.2 État runtime --------------------------------------------------- */
  const [status, setStatus] = useState<TrainingStatus | null>(null);
  const [tensorInfo, setTensorInfo] = useState('');
  const [actionError, setActionError] = useState('');
  // Gradio engine: stopped during training ("Free VRAM"), restarted by the server when training ends.
  const [engineState, setEngineState] = useState<string | null>(null);
  const engineStateRef = useRef<string | null>(null);
  const [copied, setCopied] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);
  const logLines = useMemo(() => markLogLines(status?.log ?? ''), [status?.log]);
  const markedRef = useRef(false);
  /** Checkpoint already put into "Resume from" (so a later edit of the field is not overwritten). */
  const offeredRef = useRef<string | null>(null);

  const isActive = status ? ACTIVE_STATES.includes(status.state) : false;
  const isResuming = !isActive && !!status?.resumeFrom && !!params.resumeCheckpoint.trim();

  /* -- 5.3 Polling -------------------------------------------------------- */
  /**
   * On interroge /status en continu tant qu'un entraînement tourne, et une fois
   * au montage : si l'utilisateur recharge la page pendant un entraînement, il
   * doit retrouver la progression en cours (l'état vit côté serveur).
   */
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let busy = false;

    // Read at once when the tab opens (it waited a first 1.5 s), then every POLL_INTERVAL_MS, one request at a time.
    const read = async () => {
      if (busy) return;
      busy = true;
      try {
        const s = await trainingApi.trainingStatus(token);
        if (cancelled) return;
        setStatus(s);
        if (ACTIVE_STATES.includes(s.state)) {
          engineStateRef.current = null; // read the engine again once the run is over
        } else if (engineStateRef.current !== 'ready') {
          const engine = await fetchEngineState();
          if (cancelled) return;
          engineStateRef.current = engine;
          setEngineState(engine);
        }
        // Paused, failed, or cut with the Studio: the last checkpoint goes into "Resume from", so "Resume" carries on from there.
        const offered = offeredRef.current;
        if (s.resumeFrom && s.resumeFrom !== offered) {
          const ckpt = s.resumeFrom;
          offeredRef.current = ckpt;
          setParams(p => (p.resumeCheckpoint === ckpt ? p : { ...p, resumeCheckpoint: ckpt }));
        } else if (s.state === 'completed' && offered) {
          // Gone to its end: the next one does not start from there.
          offeredRef.current = null;
          setParams(p => (p.resumeCheckpoint === offered ? { ...p, resumeCheckpoint: '' } : p));
        }
        if (s.state === 'completed' && !markedRef.current) {
          markedRef.current = true;
          markStep('train');
        }
        if (ACTIVE_STATES.includes(s.state)) markedRef.current = false;
      } catch {
        /* erreur réseau ponctuelle : on retentera au prochain tick */
      } finally {
        busy = false;
      }
    };
    void read();
    const timer = setInterval(() => { void read(); }, POLL_INTERVAL_MS);

    return () => { cancelled = true; clearInterval(timer); };
  }, [token, markStep]);

  /* -- 5.4 Actions -------------------------------------------------------- */

  const handleLoadTensors = useCallback(async () => {
    if (!token) return;
    try {
      const result = await trainingApi.loadTensors(params.tensorDir, token);
      setTensorInfo(result.status);
    } catch (error) {
      setTensorInfo(`${t('error') || 'Erreur'}: ${error instanceof Error ? error.message : ''}`);
    }
  }, [token, params.tensorDir, t]);

  // What the remembered folder holds is shown at once: the "Load" button only reads it, the training does
  // not need the click.
  useEffect(() => {
    const folder = rememberedTensorFolder();
    if (!token || !folder) return;
    let cancelled = false;
    trainingApi.loadTensors(folder, token)
      .then((result) => { if (!cancelled) setTensorInfo((shown) => shown || result.status); })
      .catch(() => { /* server unreachable: the button says why */ });
    return () => { cancelled = true; };
  }, [token]);

  /** A start is sent: a double click sent two. The ref, for the second click comes before the button is drawn disabled. */
  const isStartingRef = useRef(false);
  const [isStarting, setIsStarting] = useState(false);
  const handleStart = useCallback(async () => {
    if (!token || isStartingRef.current) return;
    isStartingRef.current = true;
    setIsStarting(true);
    setActionError('');
    touchedRef.current = true;
    remember();
    try {
      await trainingApi.startTraining({
        ...params,
        resumeCheckpoint: params.resumeCheckpoint.trim() || null,
      }, token);
      engineStateRef.current = null;
      setStatus(s => (s ? { ...s, state: 'starting', message: t('starting') } : s));
      // Relance immédiate du polling
      const fresh = await trainingApi.trainingStatus(token);
      setStatus(fresh);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      setActionError(code === 'engine_working' ? t('trainEngineWorking')
        : code === 'benchmark_running' ? t('benchmarkRunningBusy')
        : code === 'resume_checkpoint' ? t('trainResumeCheckpoint')
        : diskFullText(error, t) ?? (error instanceof Error ? error.message : t('trainStartFailed')));
    } finally {
      isStartingRef.current = false;
      setIsStarting(false);
    }
  }, [token, params, t, remember]);

  const handlePause = useCallback(async () => {
    if (!token) return;
    setActionError('');
    try {
      await trainingApi.pauseTraining(token);
      const fresh = await trainingApi.trainingStatus(token);
      setStatus(fresh);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('trainPauseFailed'));
    }
  }, [token, t]);

  const handleStop = useCallback(async () => {
    if (!token) return;
    try {
      await trainingApi.stopTraining(token);
      const fresh = await trainingApi.trainingStatus(token);
      setStatus(fresh);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('trainStopFailed'));
    }
  }, [token, t]);

  const handleRestartPipeline = useCallback(async () => {
    if (!token) return;
    try {
      await trainingApi.restartPipeline(token);
      engineStateRef.current = null;
      setEngineState('starting');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t('trainRestartFailed'));
    }
  }, [token, t]);

  const handleCopyPath = useCallback(() => {
    if (!status?.outputPath) return;
    void copyText(status.outputPath).then((ok) => {
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [status?.outputPath]);

  /* -- 5.5 Rendu ---------------------------------------------------------- */

  const progressPct = status && status.totalEpochs > 0
    ? Math.min(100, Math.round((status.epoch / status.totalEpochs) * 100))
    : 0;

  return (
    <>
      {/* ---- Jeu de données prétraité ---- */}
      <Section title={t('preprocessedDataset') || 'Jeu de données prétraité'}>
        <div className="flex gap-2">
          <input
            type="text"
            value={params.tensorDir}
            onChange={e => { set('tensorDir', e.target.value); rememberTensorFolder(e.target.value); }}
            disabled={isActive}
            className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
          />
          <button
            type="button"
            onClick={handleLoadTensors}
            disabled={isActive}
            className="px-3 py-1.5 bg-blue-500/20 hover:bg-blue-500/30 text-blue-500 dark:text-blue-400 rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
          >
            <FolderOpen size={14} />
            {t('load') || 'Charger'}
          </button>
        </div>
        {tensorInfo && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5 break-words whitespace-pre-wrap">
            {tensorInfo}
          </p>
        )}
      </Section>

      {/* ---- Modèle de base ---- */}
      <Section title={t('baseModel') || 'Modèle de base'}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
          {activeModel ? (
            <div className="lg:col-span-2 text-xs text-zinc-500 dark:text-zinc-400 break-words">
              {t('trainingModelCurrent') || 'Model used for training:'}{' '}
              <span className="font-semibold text-zinc-800 dark:text-zinc-200">{activeModel}</span>
              <span className="block text-[10px] mt-0.5 leading-relaxed">
                {t('trainingModelHint') ||
                  'This is the model currently loaded. To train with another model, load it in the Create tab, then run the preprocessing again: the tensors belong to one model.'}
              </span>
            </div>
          ) : (
            <FieldRow label={t('modelVariant') || 'Variante'}>
              <select
                value={params.modelVariant}
                onChange={e => set('modelVariant', e.target.value)}
                disabled={isActive}
                className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
              >
                {MODEL_VARIANTS.map(v => <option key={v} value={v}>{v}</option>)}
              </select>
            </FieldRow>
          )}
          <FieldRow label={t('checkpointDir') || 'Dossier checkpoints'}>
            <input
              type="text"
              value={params.checkpointDir}
              onChange={e => set('checkpointDir', e.target.value)}
              disabled={isActive}
              className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
            />
          </FieldRow>
        </div>
      </Section>

      {/* ---- Préréglage ---- */}
      <Section title={t('trainingPreset') || 'Préréglage'}>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={presetId}
            onChange={e => { touchedRef.current = true; applyPreset(e.target.value); }}
            disabled={isActive}
            className={`${INPUT_CLASS} disabled:opacity-50`}
          >
            <option value={DEFAULT_PRESET}>{t('trainingPresetStudio')}</option>
            {TRAINING_PRESETS.map(p => <option key={p.id} value={p.id}>{t(p.labelKey)}</option>)}
          </select>
          {presetModified && (
            <span className="text-[11px] text-amber-500">({t('trainingPresetModified')})</span>
          )}
          {detectedVram != null && (
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {fillTemplate(t('trainingPresetDetected'), { vram: detectedVram.toFixed(1) })}
            </span>
          )}
        </div>
        <p className="text-[10px] text-zinc-500 mt-1.5 leading-relaxed">{t('trainingPresetHint')}</p>
      </Section>

      {/* ---- Paramètres adaptateur & entraînement ---- */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Section title={t('loraSettings') || 'Paramètres de l\'adaptateur'}>
          <div className="space-y-2">
            <FieldRow label={t('adapterType') || 'Type'}>
              <select
                value={params.adapterType}
                onChange={e => set('adapterType', e.target.value as 'lora' | 'lokr')}
                disabled={isActive}
                className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
              >
                <option value="lora">LoRA</option>
                <option value="lokr">LoKr</option>
              </select>
            </FieldRow>
            <FieldRow label={t('attentionType')}>
              <select
                value={params.attentionType}
                onChange={e => set('attentionType', e.target.value)}
                disabled={isActive}
                className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
              >
                {ATTENTION_TYPES.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </FieldRow>
            <ParamSlider
              label={`${t('loraRank') || 'Rang'} (r)`}
              value={params.rank} min={4} max={256} step={4}
              onChange={v => set('rank', v)}
            />
            <ParamSlider
              label={`${t('loraAlpha') || 'Alpha'} (a)`}
              value={params.alpha} min={4} max={512} step={4}
              onChange={v => set('alpha', v)}
            />
            {/* LyCORIS has no dropout for a LoKr: it changed nothing. */}
            {params.adapterType === 'lora' && (
              <ParamSlider
                label={t('dropout') || 'Dropout'}
                value={params.dropout} min={0} max={0.5} step={0.05}
                onChange={v => set('dropout', v)}
              />
            )}
            <p className="text-[10px] text-zinc-500 leading-relaxed">
              {t('rankHint') ||
                'Rang faible (8–16) = moins de surapprentissage sur petit dataset. Alpha ≈ 2× le rang.'}
            </p>
          </div>
        </Section>

        <Section title={t('trainingParameters') || "Paramètres d'entraînement"}>
          <div className="space-y-2">
            <FieldRow label={t('learningRate') || "Taux d'apprentissage"}>
              <input
                type="number" step={0.00001}
                value={params.learningRate}
                onChange={e => set('learningRate', parseFloat(e.target.value) || 0.0001)}
                disabled={isActive}
                className={`w-28 ${INPUT_CLASS} disabled:opacity-50`}
              />
            </FieldRow>
            <ParamSlider
              label={t('maxEpochs') || 'Époques'}
              value={params.epochs} min={10} max={2000} step={10}
              onChange={v => set('epochs', v)}
            />
            <ParamSlider
              label={t('batchSize') || 'Taille de lot'}
              value={params.batchSize} min={1} max={8} step={1}
              onChange={v => set('batchSize', v)}
            />
            <ParamSlider
              label={t('gradientAccumulation') || 'Accumulation de gradient'}
              value={params.gradientAccumulation} min={1} max={16} step={1}
              onChange={v => set('gradientAccumulation', v)}
            />
            <ParamSlider
              label={t('saveEvery') || 'Sauvegarder toutes les N époques'}
              value={params.saveEvery} min={1} max={200} step={1}
              onChange={v => set('saveEvery', v)}
            />
            <ParamSlider
              label={t('cfgRatio')}
              value={params.cfgRatio} min={0} max={0.5} step={0.05}
              onChange={v => set('cfgRatio', v)}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <FieldRow label={t('trainingSchedulerType')}>
                <select
                  value={params.schedulerType}
                  onChange={e => set('schedulerType', e.target.value)}
                  disabled={isActive}
                  className={`flex-1 min-w-0 ${INPUT_CLASS} disabled:opacity-50`}
                >
                  {SCHEDULER_TYPES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </FieldRow>
              <FieldRow label={t('warmupSteps')}>
                <input
                  type="number" min={0} step={10}
                  value={params.warmupSteps}
                  onChange={e => set('warmupSteps', Math.max(0, parseInt(e.target.value) || 0))}
                  disabled={isActive}
                  className={`w-24 ${INPUT_CLASS} disabled:opacity-50`}
                />
              </FieldRow>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <FieldRow label={t('seed') || 'Graine'}>
                <input
                  type="number"
                  value={params.seed}
                  onChange={e => set('seed', parseInt(e.target.value) || 42)}
                  disabled={isActive}
                  className={`w-20 ${INPUT_CLASS} disabled:opacity-50`}
                />
              </FieldRow>
            </div>
            <p className="text-[10px] text-zinc-500 leading-relaxed">{t('warmupHint')}</p>
          </div>
        </Section>
      </div>

      {/* ---- Mémoire & performance ---- */}
      <Section title={t('memorySettings') || 'Mémoire et performance'}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
          <FieldRow label={t('optimizer') || 'Optimiseur'}>
            <select
              value={params.optimizerType}
              onChange={e => setOptimizer(e.target.value)}
              disabled={isActive}
              className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
            >
              {OPTIMIZERS.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </FieldRow>
          <FieldRow label={t('precision') || 'Précision'}>
            <select
              value={params.precision}
              onChange={e => set('precision', e.target.value)}
              disabled={isActive}
              className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
            >
              {PRECISIONS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </FieldRow>
        </div>
        {params.optimizerType === 'prodigy' && <p className="text-[10px] text-zinc-500 mt-1.5 leading-relaxed">{t('prodigyHint')}</p>}

        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <input
              type="checkbox" checked={params.gradientCheckpointing}
              onChange={e => set('gradientCheckpointing', e.target.checked)}
              disabled={isActive}
              className="w-3 h-3 accent-pink-500"
            />
            {t('gradientCheckpointing') || 'Gradient checkpointing'}
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <input
              type="checkbox" checked={params.offloadEncoder}
              onChange={e => set('offloadEncoder', e.target.checked)}
              disabled={isActive}
              className="w-3 h-3 accent-pink-500"
            />
            {t('offloadEncoder') || 'Offload encodeur'}
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <input
              type="checkbox" checked={params.streamBlocks}
              onChange={e => set('streamBlocks', e.target.checked)}
              disabled={isActive}
              className="w-3 h-3 accent-pink-500"
            />
            {t('streamBlocks') || 'Small-card mode (weights by blocks)'}
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <input
              type="checkbox" checked={params.freeVram}
              onChange={e => set('freeVram', e.target.checked)}
              disabled={isActive}
              className="w-3 h-3 accent-pink-500"
            />
            {t('freeVram') || 'Libérer la VRAM (arrête le serveur pendant l\'entraînement)'}
          </label>
        </div>
        <p className="text-[10px] text-zinc-500 mt-1.5 leading-relaxed">
          {t('freeVramHint') ||
            'Le serveur de génération garde le modèle en VRAM. Sur une carte de 8 Go, l\'entraînement échoue si on ne l\'arrête pas.'}
        </p>
        <p className="text-[10px] text-zinc-500 mt-1 leading-relaxed">
          {t('streamBlocksHint') ||
            'The model weights stay in RAM and go to the card one block at a time: a LoRA trains in about 1 to 2 GB of VRAM (the XL model too), about 1.6 times slower. LoRA and LoKr.'}
        </p>
      </Section>

      {/* ---- Sortie ---- */}
      <Section title={t('outputDirectory') || 'Sortie'}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
          <FieldRow label={t('outputDirectory') || 'Dossier de sortie'}>
            <input
              type="text"
              value={params.outputDir}
              onChange={e => set('outputDir', e.target.value)}
              disabled={isActive}
              className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
            />
          </FieldRow>
          <FieldRow label={t('resumeCheckpoint') || 'Reprendre depuis'}>
            <input
              type="text"
              value={params.resumeCheckpoint}
              onChange={e => set('resumeCheckpoint', e.target.value)}
              disabled={isActive}
              className={`flex-1 ${INPUT_CLASS} disabled:opacity-50`}
              placeholder={t('optional') || '(facultatif)'}
            />
          </FieldRow>
        </div>
      </Section>

      {/* ---- Contrôles ---- */}
      {isResuming && <p className="text-xs text-amber-600 dark:text-amber-400">{t('trainingResumeHint')}</p>}
      <div className="flex gap-2">
        {!isActive ? (
          <button
            type="button"
            onClick={handleStart}
            disabled={isStarting}
            className="disabled:opacity-60 flex-1 py-2.5 bg-gradient-to-r from-pink-500 to-purple-600 hover:from-pink-600 hover:to-purple-700 text-white rounded-lg text-sm font-medium flex items-center justify-center gap-2"
          >
            <Play size={16} />
            {isResuming
              ? (t('resumeTraining') || "Reprendre l'entraînement")
              : (t('startTraining') || "Lancer l'entraînement")}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={handlePause}
              disabled={!!status?.pauseRequested || !!status?.stopping}
              title={t('pauseTrainingHint')}
              data-testid="train-pause"
              className="flex-1 py-2.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-600 dark:text-amber-400 rounded-lg text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <Pause size={16} />
              {status?.pauseRequested
                ? (t('pauseTrainingPending') || 'Pause demandée…')
                : (t('pauseTraining') || "Pause en fin d'époque")}
            </button>
            <button
              type="button"
              onClick={handleStop}
              disabled={!!status?.stopping}
              className="disabled:opacity-60 px-4 py-2.5 bg-red-500/20 hover:bg-red-500/30 text-red-500 dark:text-red-400 rounded-lg text-sm font-medium flex items-center justify-center gap-2"
            >
              <Square size={16} />
              {t('stopTraining') || "Arrêter l'entraînement"}
            </button>
          </>
        )}

        {!isActive && (engineState === 'stopped' || engineState === 'error') && (
          <button
            type="button"
            onClick={handleRestartPipeline}
            className="px-4 py-2.5 bg-blue-500/20 hover:bg-blue-500/30 text-blue-500 dark:text-blue-400 rounded-lg text-sm font-medium flex items-center gap-2"
          >
            <RotateCw size={16} />
            {t('restartPipeline') || 'Relancer le serveur'}
          </button>
        )}

        {!isActive && (engineState === 'starting' || engineState === 'loading_model' || engineState === 'restarting') && (
          <span className="px-2 py-2.5 text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-2">
            <RotateCw size={14} className="animate-spin" />
            {t('engineRestarting')}
          </span>
        )}
      </div>

      {actionError && (
        <p className="text-xs text-red-500 dark:text-red-400 break-words">{actionError}</p>
      )}

      {/* ---- Progression ---- */}
      {status && status.state !== 'idle' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <Section title={t('trainingProgress') || 'Progression'}>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-600 dark:text-zinc-300">{status.message}</span>
                <span className="font-mono text-zinc-500">
                  {status.epoch}/{status.totalEpochs || '?'}
                </span>
              </div>

              {status.state === 'error' && status.lastError && (
                <p role="alert" className="text-xs text-red-500 dark:text-red-400 break-words whitespace-pre-wrap max-h-40 overflow-y-auto">{status.lastError}</p>
              )}

              <div className="h-1.5 bg-zinc-200 dark:bg-white/10 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    status.state === 'error' ? 'bg-red-500'
                      : status.state === 'completed' ? 'bg-green-500'
                      : status.state === 'paused' ? 'bg-amber-500'
                      : 'bg-gradient-to-r from-pink-500 to-purple-600'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] font-mono">
                <div className="flex justify-between">
                  <span className="text-zinc-500">{t('trainingLoss')}</span>
                  <span className="text-zinc-700 dark:text-zinc-300">
                    {status.loss?.toFixed(4) ?? '--'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">{t('bestLoss')}</span>
                  <span className="text-green-600 dark:text-green-400">
                    {status.bestLoss?.toFixed(4) ?? '--'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">{t('elapsed') || 'Écoulé'}</span>
                  <span className="text-zinc-700 dark:text-zinc-300">
                    {formatDuration(status.elapsedSec)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">ETA</span>
                  <span className="text-zinc-700 dark:text-zinc-300">
                    {formatDuration(status.etaSec)}
                  </span>
                </div>
              </div>

              {status.outputPath && (
                <div className="flex items-center gap-2 p-2 bg-green-500/10 rounded-lg">
                  <code className="flex-1 text-[10px] text-green-700 dark:text-green-400 break-all">
                    {status.outputPath}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyPath}
                    className="p-1 text-green-600 dark:text-green-400 hover:bg-green-500/20 rounded"
                    aria-label={t('copyPath') || 'Copier le chemin'}
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              )}
            </div>
          </Section>

          <Section title={t('trainingLoss') || 'Perte'}>
            {status.metrics.length >= 2 ? (
              <div className="bg-black/5 dark:bg-black/20 rounded-lg p-2">
                <LossChart points={status.metrics} ariaLabel={t('lossCurve')} />
              </div>
            ) : (
              <p className="text-[11px] text-zinc-500">
                {t('waitingForMetrics') || 'En attente des premières époques...'}
              </p>
            )}
          </Section>
        </div>
      )}

      {/* ---- Journal ---- */}
      {status?.log && (
        <Section title={t('trainingLog') || 'Journal'}>
          <pre
            ref={logRef}
            className="text-[10px] text-zinc-600 dark:text-zinc-400 bg-black/5 dark:bg-black/20 rounded-lg p-2 max-h-56 overflow-y-auto whitespace-pre-wrap"
          >
            {logLines.map((line, i) => (
              <div key={i} className={line.error ? 'text-red-500 dark:text-red-400 font-semibold' : undefined}>
                {line.text || '\u00a0'}
              </div>
            ))}
          </pre>
        </Section>
      )}
    </>
  );
};
