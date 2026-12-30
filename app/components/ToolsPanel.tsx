import { diskFullText } from '../utils/diskFull';
import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
  Square, Loader2,
  AlertCircle, CheckCircle2, ArrowRightLeft, GitMerge, Layers, Gauge, FileMusic,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import type { Song } from '../types';
import type { UploadTrackLike } from '../services/uploadSong';
import { BenchmarkTool } from './BenchmarkTool';
import { ScoreTool } from './ScoreTool';
import { fillTemplate } from '../utils/fillTemplate';

type ToolTab = 'score' | 'bf16' | 'merge' | 'bake' | 'bench';

interface ToolStatus {
  status: 'idle' | 'running' | 'done' | 'error';
  error?: string;
  /** It never started. */
  refused?: boolean;
  lastEvent?: Record<string, unknown>;
  events?: Array<Record<string, unknown>>;
  cancelled?: boolean;
  elapsed?: number;
}

// ── Shared Section component (defined before usage) ──────────────────

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="bg-white/[0.02] border border-white/5 rounded-xl p-3">
    <h3 className="text-xs font-semibold text-zinc-300 mb-2">{title}</h3>
    {children}
  </div>
);

// ── Shared helpers ───────────────────────────────────────────────────

function useAuthHeaders() {
  const { token } = useAuth();
  const headersRef = useRef({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });
  useEffect(() => {
    headersRef.current = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  }, [token]);
  return headersRef;
}

interface ModelEntry {
  name: string;
  path: string;
  sizeMb: number;
  safetensorCount: number;
  isBf16: boolean;
}

function useModelList() {
  const headersRef = useAuthHeaders();
  const [models, setModels] = useState<ModelEntry[]>([]);
  const [checkpointsDir, setCheckpointsDir] = useState('');
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/tools/models', { headers: headersRef.current });
      if (res.ok) {
        const data = await res.json();
        setModels(data.models || []);
        setCheckpointsDir(data.checkpointsDir || '');
      }
    } catch {} finally {
      setLoading(false);
    }
  }, [headersRef]);

  useEffect(() => { void refresh(); }, [refresh]);

  return { models, checkpointsDir, loading, refresh };
}

/** "18800MB → 9400MB (50% saved)", as far as the tool says it (a merge gives no size, a bake only the new one). */
const sizes = (e: Record<string, unknown>, saved: (pct: string) => string): string => [
  [e.source_size_mb, e.output_size_mb].filter((mb) => mb !== undefined).map((mb) => `${mb}MB`).join(' → '),
  e.savings_pct ? `(${saved(String(e.savings_pct))})` : '',
].filter(Boolean).join(' ');

function formatEventLog(e: Record<string, unknown>): string | null {
  switch (e.event) {
    case 'tensor_progress': return null; // skip, shown in progress bar
    case 'file_start': return `Converting: ${e.file} (${e.file_idx}/${e.total_files})`;
    case 'file_done': return `Done: ${e.file} (${e.tensors} tensors)`;
    case 'status': return String(e.message);
    case 'done': return `Complete! ${sizes(e, (pct) => `${pct}% saved`)}`.trim();
    case 'analyze': return `Source: ${e.display_name ?? e.model_a} | ${e.safetensor_count ?? e.files_a ?? ''} safetensors`;
    case 'error': return `Error: ${e.message}`;
    default: return JSON.stringify(e);
  }
}

const isKnown = (data: ToolStatus): boolean => ['running', 'done', 'error'].includes(data.status);

/**
 * One tool of the server (/api/tools/<name>). The run belongs to the server: when the tab opens, a tool still running, or that ended
 * while the tab was closed, is shown again.
 */
function useTool(name: 'bf16' | 'merge' | 'bake', title: string, onDone: () => void) {
  const { token } = useAuth();
  const { t } = useI18n();
  const [status, setStatus] = useState<ToolStatus>({ status: 'idle' });
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const logEndRef = useRef<HTMLSpanElement>(null);
  const call = useCallback((action: string, body?: object) => fetch(`/api/tools/${name}/${action}`, {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(action === 'status' ? {} : { method: 'POST', body: body && JSON.stringify(body) }),
  }), [name, token]);

  const stopPolling = useCallback(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
  }, []);

  // One status request at a time, and an answer is kept only while its polling is still the current one. A request slower
  // than the 500 ms between polls used to be overtaken: the next one came back "done" and stopped the polling, then the slow
  // one arrived "running" and the tool stayed "running" for good.
  const startPolling = useCallback(() => {
    stopPolling();
    let busy = false;
    const id: ReturnType<typeof setInterval> = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await call('status');
        if (!res.ok || pollRef.current !== id) return;
        const data: ToolStatus = await res.json();
        if (pollRef.current !== id || !isKnown(data)) return;
        setStatus(data);
        if (data.status !== 'running') stopPolling();
      } catch {
        // Connection lost — will retry on next interval
      } finally {
        busy = false;
      }
    }, 500);
    pollRef.current = id;
  }, [call, stopPolling]);

  const touchedRef = useRef(false);
  useEffect(() => {
    let left = false;
    call('status').then(async (res) => {
      const data: ToolStatus = await res.json();
      if (left || touchedRef.current || !res.ok || !isKnown(data)) return;
      setStatus(data);
      if (data.status === 'running') startPolling();
    }).catch(() => { /* no server: nothing to show */ });
    return () => { left = true; stopPolling(); };
  }, [call, startPolling, stopPolling]);

  const start = async (body: object) => {
    touchedRef.current = true;
    setStatus({ status: 'running' });
    try {
      await call('reset');
      const res = await call('start', body);
      const data = await res.json();
      if (!res.ok) throw new Error(diskFullText(data, t) ?? data.error ?? 'Failed to start');
      startPolling();
    } catch (e) {
      setStatus({ status: 'error', refused: true, error: e instanceof Error ? e.message : 'Failed' });
    }
  };

  const stop = async () => {
    stopPolling();
    await call('stop').catch(() => {});
    setStatus((prev) => ({ ...prev, status: 'error', cancelled: true }));
  };

  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => { if (status.status === 'done') onDoneRef.current(); }, [status.status]);

  const log = useMemo(() => status.refused ? [] : [
    `${title} ${t('toolStarted')}`,
    ...(status.events ?? []).map(formatEventLog).filter((l): l is string => l !== null),
    ...(status.cancelled ? [t('toolCancelled')] : []),
  ], [status, title, t]);
  useEffect(() => { logEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [log.length]);

  return { status: status.cancelled ? { ...status, error: t('toolCancelled') } : status, log, logEndRef, start, stop };
}

const SELECT_CLASS = "w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-2 text-sm text-zinc-900 dark:text-zinc-200 focus:outline-none focus:border-pink-500/50 [&>option]:bg-white [&>option]:dark:bg-zinc-800";

const StartStop: React.FC<{
  isRunning: boolean; disabled: boolean; colors: string; icon: React.ReactNode; startText: string; stopText: string; onStart: () => void; onStop: () => void;
}> = ({ isRunning, disabled, colors, icon, startText, stopText, onStart, onStop }) => (
  <div className="flex gap-2">
    {!isRunning ? (
      <button onClick={onStart} disabled={disabled}
        className={`flex-1 py-2.5 bg-gradient-to-r ${colors} text-white rounded-lg text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50`}>
        {icon}
        {startText}
      </button>
    ) : (
      <button onClick={onStop}
        className="flex-1 py-2.5 bg-red-500/20 hover:bg-red-500/30 text-red-400 rounded-lg text-sm font-medium flex items-center justify-center gap-2">
        <Square size={16} />
        {stopText}
      </button>
    )}
  </div>
);

// ── Progress display component ───────────────────────────────────────

const ProgressSection: React.FC<{
  title: string;
  status: ToolStatus;
  log: string[];
  logEndRef: React.RefObject<HTMLSpanElement | null>;
  barColor: string;
  spinnerColor: string;
  doneText: string;
  runningText: string;
}> = ({ title, status, log, logEndRef, barColor, spinnerColor, doneText, runningText }) => {
  const { t } = useI18n();
  const isRunning = status.status === 'running';
  const isDone = status.status === 'done';
  const isError = status.status === 'error';

  const lastEvt = status.lastEvent;
  const progressText = lastEvt?.event === 'tensor_progress'
    ? fillTemplate(t('toolTensorProgress'), {
        file: String(lastEvt.file ?? ''), current: String(lastEvt.current ?? 0), total: String(lastEvt.total ?? 0), index: String(lastEvt.file_idx ?? 0), files: String(lastEvt.total_files ?? 0),
      })
    : isDone && lastEvt?.event === 'done'
    ? sizes(lastEvt, (count) => fillTemplate(t('toolSaved'), { count }))
    : isError ? (status.error || t('error')) : runningText;
  const progressPct = lastEvt?.event === 'tensor_progress' && lastEvt.total
    ? Math.round((Number(lastEvt.current) / Number(lastEvt.total)) * 100)
    : isDone ? 100 : 0;

  return (
    <Section title={title}>
      <div className="mb-2">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] text-zinc-400">{progressText}</span>
          <span className="text-[10px] text-zinc-500">{progressPct}%</span>
        </div>
        <div className="w-full h-1.5 bg-black/20 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${isDone ? 'bg-green-500' : isError ? 'bg-red-500' : barColor}`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="flex items-center gap-2 mb-2">
        {isRunning && <Loader2 size={14} className={`animate-spin ${spinnerColor}`} />}
        {isDone && <CheckCircle2 size={14} className="text-green-400" />}
        {isError && <AlertCircle size={14} className="text-red-400" />}
        <span className={`text-xs ${isDone ? 'text-green-400' : isError ? 'text-red-400' : 'text-zinc-300'}`}>
          {isDone ? doneText : isError ? (status.error || t('error')) : runningText}
        </span>
        {status.elapsed && (
          <span className="text-[10px] text-zinc-500 ml-auto">
            {Math.round(status.elapsed / 1000)}s
          </span>
        )}
      </div>

      {log.length > 0 && (
        <pre className="text-[10px] text-zinc-400 bg-black/20 rounded-lg p-2 max-h-32 overflow-y-auto whitespace-pre-wrap">
          {log.join('\n')}
          <span ref={logEndRef} />
        </pre>
      )}
    </Section>
  );
};

// ── BF16 Converter Tool ──────────────────────────────────────────────

const BF16Tool: React.FC = () => {
  const { t } = useI18n();
  const { models, checkpointsDir, refresh: refreshModels } = useModelList();

  const [selectedModel, setSelectedModel] = useState('');

  const { status, log, logEndRef, start, stop } = useTool('bf16', t('bf16Title'), () => void refreshModels());

  // Filter: only non-bf16 models (candidates for conversion)
  const convertibleModels = models.filter(m => !m.isBf16);
  const selected = models.find(m => m.name === selectedModel);

  const handleStart = () => {
    // The script creates the "-bf16" folder next to the source.
    if (selected) void start({ sourcePath: selected.path, outputDir: checkpointsDir });
  };

  const isRunning = status.status === 'running';

  return (
    <div className="space-y-3">
      <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3">
        <p className="text-xs text-blue-300">{t('bf16Description')}</p>
      </div>

      <Section title={t('bf16Source')}>
        <select
          value={selectedModel}
          onChange={e => setSelectedModel(e.target.value)}
          className={SELECT_CLASS}
        >
          <option value="">{t('bf16SelectModel')}</option>
          {convertibleModels.map(m => (
            <option key={m.name} value={m.name}>
              {m.name} — {m.sizeMb} MB ({fillTemplate(t('modelFileCount'), { count: m.safetensorCount })}) → ~{Math.round(m.sizeMb / 2)} MB
            </option>
          ))}
        </select>
        {selected && (
          <p className="text-[10px] text-zinc-500 mt-1.5">
            {t('bf16OutputHint')} → {selected.name}-bf16
          </p>
        )}
        {convertibleModels.length === 0 && (
          <p className="text-[10px] text-zinc-500 mt-1.5">{t('bf16NoModels')}</p>
        )}
      </Section>

      <StartStop
        isRunning={isRunning} disabled={!selected} colors="from-blue-500 to-cyan-600 hover:from-blue-600 hover:to-cyan-700" icon={<ArrowRightLeft size={16} />}
        startText={t('bf16Start')} stopText={t('bf16Stop')} onStart={handleStart} onStop={() => void stop()}
      />

      {status.status !== 'idle' && (
        <ProgressSection
          title={t('bf16Progress')} status={status} log={log} logEndRef={logEndRef}
          barColor="bg-blue-500" spinnerColor="text-blue-400" doneText={t('bf16Done')} runningText={t('bf16Running')}
        />
      )}
    </div>
  );
};

// ── Merge Tool ───────────────────────────────────────────────────────

const MergeTool: React.FC = () => {
  const { t } = useI18n();
  const { models, checkpointsDir, refresh: refreshModels } = useModelList();

  const [modelAName, setModelAName] = useState('');
  const [modelBName, setModelBName] = useState('');
  const [outputName, setOutputName] = useState('');
  const [alpha, setAlpha] = useState(0.5);
  const [method, setMethod] = useState('weighted_sum');

  const { status, log, logEndRef, start, stop } = useTool('merge', t('mergeTitle'), () => void refreshModels());

  const modelA = models.find(m => m.name === modelAName);
  const modelB = models.find(m => m.name === modelBName);

  // "merge" in the name: the Studio goes by it (shared/models.ts). A merge with a Turbo named without it was run as a Turbo, without CFG.
  const autoOutputName = modelAName && modelBName
    ? `${modelAName.replace(/\//g, '-')}-merge-${modelBName.replace(/\//g, '-').replace('acestep-v15-', '')}-a${alpha.toFixed(2)}`
    : '';
  const finalOutputName = outputName.trim() || autoOutputName;

  const handleStart = () => {
    if (modelA && modelB) void start({ modelA: modelA.path, modelB: modelB.path, outputDir: `${checkpointsDir}/${finalOutputName}`, alpha, method });
  };

  const isRunning = status.status === 'running';

  return (
    <div className="space-y-3">
      <div className="bg-purple-500/10 border border-purple-500/20 rounded-xl p-3">
        <p className="text-xs text-purple-300">{t('mergeDescription')}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Section title={`${t('mergeModelA')} (${t('mergeRoleBase')})`}>
          <select value={modelAName} onChange={e => setModelAName(e.target.value)} className={SELECT_CLASS}>
            <option value="">{t('bf16SelectModel')}</option>
            {models.map(m => (
              <option key={m.name} value={m.name}>{m.name} — {m.sizeMb} MB</option>
            ))}
          </select>
        </Section>
        <Section title={`${t('mergeModelB')} (${t('mergeRoleOther')})`}>
          <select value={modelBName} onChange={e => setModelBName(e.target.value)} className={SELECT_CLASS}>
            <option value="">{t('bf16SelectModel')}</option>
            {models.filter(m => m.name !== modelAName).map(m => (
              <option key={m.name} value={m.name}>{m.name} — {m.sizeMb} MB</option>
            ))}
          </select>
        </Section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Section title={t('mergeMethod')}>
          <select value={method} onChange={e => setMethod(e.target.value)} className={SELECT_CLASS}>
            <option value="weighted_sum">{t('mergeMethodWeightedSum')}</option>
            <option value="add_difference">{t('mergeMethodAddDiff')}</option>
            <option value="multiply">{t('mergeMethodMultiply')}</option>
          </select>
          <p className="text-[10px] text-zinc-500 mt-1">
            {method === 'weighted_sum' && '(1-α)×A + α×B'}
            {method === 'add_difference' && 'A + α×(B-A)'}
            {method === 'multiply' && 'A × (B/A)^α'}
          </p>
        </Section>
        <Section title={`${t('mergeAlpha')} (${alpha.toFixed(2)})`}>
          <input type="range" min={0} max={1} step={0.05} value={alpha}
            onChange={e => setAlpha(parseFloat(e.target.value))}
            className="w-full accent-purple-500 h-1.5" />
          <div className="flex justify-between text-[10px] text-zinc-500 mt-0.5">
            <span>0 = {t('mergeModelA')}</span>
            <span>1 = {t('mergeModelB')}</span>
          </div>
        </Section>
        <Section title={`${t('mergeOutput')} (${t('optional')})`}>
          <input type="text" value={outputName} onChange={e => setOutputName(e.target.value)}
            placeholder={autoOutputName || 'my-merged-model'}
            className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200 focus:outline-none focus:border-pink-500/50" />
          {finalOutputName && (
            <p className="text-[10px] text-zinc-500 mt-1 truncate">→ checkpoints/{finalOutputName}</p>
          )}
        </Section>
      </div>

      <StartStop
        isRunning={isRunning} disabled={!modelA || !modelB} colors="from-purple-500 to-pink-600 hover:from-purple-600 hover:to-pink-700" icon={<GitMerge size={16} />}
        startText={t('mergeStart')} stopText={t('mergeStop')} onStart={handleStart} onStop={() => void stop()}
      />

      {status.status !== 'idle' && (
        <ProgressSection
          title={t('mergeProgress')} status={status} log={log} logEndRef={logEndRef}
          barColor="bg-purple-500" spinnerColor="text-purple-400" doneText={t('mergeDone')} runningText={t('mergeRunning')}
        />
      )}
    </div>
  );
};

// ── Bake LoRA Tool ───────────────────────────────────────────────────

interface LoraEntry { name: string; path: string; sizeMb: number }

const BakeLoRATool: React.FC = () => {
  const headersRef = useAuthHeaders();
  const { t } = useI18n();
  const { models, checkpointsDir, refresh: refreshModels } = useModelList();

  const [baseModelName, setBaseModelName] = useState('');
  const [loraName, setLoraName] = useState('');
  const [outputName, setOutputName] = useState('');
  const [strength, setStrength] = useState(1.0);
  const [loras, setLoras] = useState<LoraEntry[]>([]);

  const { status, log, logEndRef, start, stop } = useTool('bake', t('bakeTitle'), () => void refreshModels());

  // Fetch LoRAs
  useEffect(() => {
    fetch('/api/tools/loras', { headers: headersRef.current })
      .then(r => r.ok ? r.json() : { loras: [] })
      .then(d => setLoras(d.loras || []))
      .catch(() => {});
  }, [headersRef]);

  const baseModel = models.find(m => m.name === baseModelName);
  const lora = loras.find(l => l.name === loraName);

  const autoOutputName = baseModelName && loraName
    ? `${baseModelName.replace(/\//g, '-')}-${loraName}-s${strength.toFixed(1)}`
    : '';
  const finalOutputName = outputName.trim() || autoOutputName;

  const handleStart = () => {
    if (baseModel && lora) void start({ basePath: baseModel.path, loraPath: lora.path, outputDir: `${checkpointsDir}/${finalOutputName}`, strength });
  };

  const isRunning = status.status === 'running';

  return (
    <div className="space-y-3">
      <div className="bg-orange-500/10 border border-orange-500/20 rounded-xl p-3">
        <p className="text-xs text-orange-300">{t('bakeDescription')}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Section title={t('bakeBaseModel')}>
          <select value={baseModelName} onChange={e => setBaseModelName(e.target.value)} className={SELECT_CLASS}>
            <option value="">{t('bf16SelectModel')}</option>
            {models.map(m => (
              <option key={m.name} value={m.name}>{m.name} — {m.sizeMb} MB</option>
            ))}
          </select>
        </Section>
        <Section title={t('bakeLoraAdapter')}>
          <select value={loraName} onChange={e => setLoraName(e.target.value)} className={SELECT_CLASS}>
            <option value="">{t('bakeSelectLora')}</option>
            {loras.map(l => (
              <option key={l.name} value={l.name}>{l.name} — {l.sizeMb} MB</option>
            ))}
          </select>
          {loras.length === 0 && (
            <p className="text-[10px] text-zinc-500 mt-1">{t('bakeNoLoras')}</p>
          )}
        </Section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Section title={`${t('bakeStrength')} (${strength.toFixed(2)})`}>
          <input type="range" min={0} max={2} step={0.05} value={strength}
            onChange={e => setStrength(parseFloat(e.target.value))}
            className="w-full accent-orange-500 h-1.5" />
          <div className="flex justify-between text-[10px] text-zinc-500 mt-0.5">
            <span>0 = {t('bakeNoEffect')}</span>
            <span>1 = {t('bakeFull')}</span>
            <span>2 = {t('bakeDouble')}</span>
          </div>
        </Section>
        <Section title={`${t('mergeOutput')} (${t('optional')})`}>
          <input type="text" value={outputName} onChange={e => setOutputName(e.target.value)}
            placeholder={autoOutputName || 'my-baked-model'}
            className="w-full bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-200 focus:outline-none focus:border-pink-500/50" />
          {finalOutputName && (
            <p className="text-[10px] text-zinc-500 mt-1 truncate">→ checkpoints/{finalOutputName}</p>
          )}
        </Section>
      </div>

      <StartStop
        isRunning={isRunning} disabled={!baseModel || !lora} colors="from-orange-500 to-amber-600 hover:from-orange-600 hover:to-amber-700" icon={<Layers size={16} />}
        startText={t('bakeStart')} stopText={t('bakeStop')} onStart={handleStart} onStop={() => void stop()}
      />

      {status.status !== 'idle' && (
        <ProgressSection
          title={t('bakeProgress')} status={status} log={log} logEndRef={logEndRef}
          barColor="bg-orange-500" spinnerColor="text-orange-400" doneText={t('bakeDone')} runningText={t('bakeRunning')}
        />
      )}
    </div>
  );
};

// ── Main ToolsPanel ──────────────────────────────────────────────────

interface ToolsPanelProps {
  /** The library, for the tools that take a song. */
  songs: Song[];
  tracks: UploadTrackLike[];
  onImported: () => void;
}

export const ToolsPanel: React.FC<ToolsPanelProps> = ({ songs, tracks, onImported }) => {
  const { t } = useI18n();
  const { token } = useAuth();
  const [activeTab, setActiveTab] = useState<ToolTab>('score');

  const tabs: { id: ToolTab; label: string; icon: React.ReactNode }[] = [
    { id: 'score', label: t('scoreButton'), icon: <FileMusic size={14} /> },
    { id: 'bf16', label: t('bf16Title'), icon: <ArrowRightLeft size={14} /> },
    { id: 'merge', label: t('mergeTitle'), icon: <GitMerge size={14} /> },
    { id: 'bake', label: t('bakeTitle'), icon: <Layers size={14} /> },
    { id: 'bench', label: t('benchTitle'), icon: <Gauge size={14} /> },
  ];

  // The tools in a column on the left (a row above on a phone); the chosen one takes the rest of the width (the benchmark needs it for its table).
  return (
    <div className="h-full w-full flex flex-col bg-zinc-50 dark:bg-suno-panel overflow-hidden">
      <div className="px-4 pt-4 pb-2 flex-shrink-0">
        <h2 className="text-lg font-bold text-zinc-900 dark:text-white">{t('tools')}</h2>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">{t('toolsDescription')}</p>
      </div>

      <div className="flex-1 flex flex-col md:flex-row min-h-0 px-4 pb-3 gap-2 md:gap-4">
        <nav data-testid="tools-nav" className="flex md:flex-col gap-1 md:w-52 flex-shrink-0 pt-1 overflow-x-auto scrollbar-hide">
          {tabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-left whitespace-nowrap flex-shrink-0 transition-all border ${activeTab === tab.id ? 'bg-pink-500/20 text-pink-400 border-pink-500/30' : 'border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-white/5'}`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="flex-1 min-w-0 overflow-y-auto py-1 space-y-3 scrollbar-hide">
          {activeTab === 'score' && <ScoreTool token={token} songs={songs} tracks={tracks} onImported={onImported} />}
          {activeTab === 'bf16' && <BF16Tool />}
          {activeTab === 'merge' && <MergeTool />}
          {activeTab === 'bake' && <BakeLoRATool />}
          {activeTab === 'bench' && <BenchmarkTool token={token} />}
        </div>
      </div>
    </div>
  );
};
