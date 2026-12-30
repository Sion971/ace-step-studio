// components/BenchmarkTool.tsx
//
// The Tools tab's benchmark (routes/benchmark.ts): the card and the model in use, the reference songs to play, Run and Stop,
// and the latest run song by song next to a chosen comparison: the imported ACE Music report (by default) or a past run.
// Flash streams its audio and the Studio delivers whole songs, so the comparison is on the time and the speed of the song.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gauge, Loader2, Play, Square, Trash2, Upload, Download } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import { benchmarkSettings } from '../utils/benchmarkSettings';
import { getModelDisplayName } from '../utils/modelNames';
import { fillTemplate } from '../utils/fillTemplate';
import { modelsApi } from '../services/modelsApi';
import { settingsApi } from '../services/api';
import { RequestError } from '../services/request';
import { benchmarkApi, type BenchLm, type BenchRun, type BenchState, type Stages } from '../services/toolsApi';
import type { TranslationKey } from '../i18n/translations';

/** The refusals of routes/benchmark.ts that the page says in its own language. */
const REFUSALS: Record<string, TranslationKey> = {
  training_running: 'benchTrainingRunning', engine_down: 'benchEngineDown', engine_busy: 'benchEngineBusy', model_changed: 'benchModelChanged',
};

/** A row to compare with: the time and speed of a song, from the reference or from a past run. */
interface Compared { seconds: number; speed: number; audioSeconds: number; peakVramMib?: number | null; firstAudioSeconds?: number | null }

const s1 = (v: number | null | undefined) => (typeof v === 'number' ? v.toFixed(1) : '—');
const x2 = (v: number | null | undefined) => (typeof v === 'number' ? `${v.toFixed(2)}×` : '—');
const gib = (mib: number | null | undefined) => (typeof mib === 'number' ? `${(mib / 1024).toFixed(2)} GiB` : '—');
/** The gap in speed, as a share of the compared one: positive when the Studio is faster. */
const gap = (speed: number | undefined, other: number | undefined) =>
  typeof speed === 'number' && typeof other === 'number' && other > 0 ? Math.round((speed / other - 1) * 100) : null;
const day = (ms: number) => new Date(ms).toLocaleString();
/** A run's name: model, VAE and the language model it used (none when the run had no language model). */
const runLabel = (r: { model: string; vae: string; lm?: BenchLm | null }) =>
  [getModelDisplayName(r.model), r.vae === 'scragvae' ? 'ScragVAE' : 'VAE', r.lm?.model ? `LM ${r.lm.model.replace('acestep-5Hz-lm-', '')}` : '']
    .filter(Boolean).join(' · ');
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const v = [...xs].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
/** Flash's first playable audio (it streams); the Studio has none, it delivers whole songs. */
const FIRST_AUDIO = 'text-sky-700 dark:text-sky-400';
const gapClass = (g: number | null) => (g === null ? 'text-zinc-500' : g >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400');
const gapText = (g: number | null) => (g === null ? '—' : `${g >= 0 ? '+' : '−'}${Math.abs(g)} %`);
/** The stages of a song, in seconds, with their colours: language model, diffusion, audio decoding, and the rest. */
const STAGE_STYLE = [
  { key: 'lm', bar: 'bg-violet-500', className: 'text-violet-600 dark:text-violet-300' },
  { key: 'dit', bar: 'bg-blue-500', className: 'text-blue-600 dark:text-blue-300' },
  { key: 'vae', bar: 'bg-emerald-500', className: 'text-emerald-700 dark:text-emerald-300' },
  { key: 'other', bar: 'bg-zinc-500', className: 'text-zinc-600 dark:text-zinc-400' },
] as const;
function stageParts(st: Stages | undefined, total?: number): number[] {
  const lm = st?.lmSeconds ?? 0;
  const dit = st?.ditSeconds ?? 0;
  const vae = st?.vaeSeconds ?? 0;
  const other = typeof total === 'number' ? Math.max(0, total - lm - dit - vae) : 0;
  return [lm, dit, vae, other];
}

export const BenchmarkTool: React.FC<{ token: string | null }> = ({ token }) => {
  const { t } = useI18n();
  const [state, setState] = useState<BenchState | null>(null);
  const [latest, setLatest] = useState<BenchRun | null>(null);
  const [model, setModel] = useState('');
  const [vae, setVae] = useState('');
  const [lm, setLm] = useState<{ model: string; backend: string } | null>(null);
  const [connected, setConnected] = useState(false);
  const [card, setCard] = useState<{ name: string; vram: number } | null>(null);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [compareWith, setCompareWith] = useState<string>('reference');
  const [repeats, setRepeats] = useState(1);
  const [compareRun, setCompareRun] = useState<BenchRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const tokenRef = useRef(token);
  const [saved, setSaved] = useState<Record<string, unknown> | null>(null);
  const suiteKey = useRef('');
  tokenRef.current = token;
  const why = (e: unknown): string => {
    if (!(e instanceof RequestError)) return t('networkError');
    const known = REFUSALS[e.code ?? ''];
    return known ? t(known) : e.message;
  };

  const loadRun = useCallback((id: string): Promise<BenchRun | null> => benchmarkApi.run(id, tokenRef.current).catch(() => null), []);

  const refresh = useCallback(async () => {
    const next = await benchmarkApi.state(tokenRef.current).catch(() => null);
    if (!next) return;
    setState(next);
    // All the songs are ticked again when the suite changes (a report with other songs was imported).
    const ids = next.suite.map((s) => s.id);
    const changed = suiteKey.current !== ids.join(',');
    suiteKey.current = ids.join(',');
    setPicked((p) => (p && !changed ? p : ids));
    if (next.current) setLatest(next.current);
    else if (next.runs[0]) setLatest(await loadRun(next.runs[0].id));
  }, [loadRun]);

  useEffect(() => {
    void refresh();
    modelsApi.status().then((d) => {
      if (typeof d.activeModel === 'string') setModel(d.activeModel);
      if (typeof d.activeVae === 'string') setVae(d.activeVae);
      setConnected(d.connected === true);
      setLm(typeof d.activeLmModel === 'string' && d.activeLmModel ? { model: d.activeLmModel, backend: String(d.activeLmBackend || 'pt') } : null);
    }).catch(() => {});
    // The settings the Create panel holds now (saved on the server a second after each change): a run measures them.
    if (tokenRef.current) settingsApi.get(tokenRef.current).then((d) => { if (d && typeof d === 'object') setSaved(d); }).catch(() => {});
    modelsApi.machine().then((d) => {
      if (typeof d.gpu === 'string') setCard({ name: d.gpu, vram: Number(d.vram_total) || 0 });
    }).catch(() => {});
  }, [refresh]);

  // While a run goes on, its songs come in one by one.
  const running = !!state?.running;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { void refresh(); }, 2000);
    return () => clearInterval(timer);
  }, [running, refresh]);

  // The comparison: the reference, or a past run (read when chosen).
  useEffect(() => {
    if (compareWith === 'reference') { setCompareRun(null); return; }
    let live = true;
    void loadRun(compareWith).then((r) => { if (live) setCompareRun(r); });
    return () => { live = false; };
  }, [compareWith, loadRun]);

  const settings = useMemo(() => (model ? benchmarkSettings(model, !!lm, saved ?? undefined) : null), [model, lm, saved]);

  const run = async () => {
    if (!settings || !picked?.length) return;
    setError(null);
    try {
      setLatest(await benchmarkApi.start({ model, songIds: picked, settings, lm, repeats }, tokenRef.current));
    } catch (e) {
      setError(why(e));
      return;
    }
    await refresh();
  };

  const stop = async () => {
    await benchmarkApi.stop(tokenRef.current).catch(() => {});
    await refresh();
  };

  const importReport = async (file: File) => {
    setImportError(null);
    let report: unknown;
    try { report = JSON.parse(await file.text()); } catch { setImportError('JSON'); return; }
    try {
      await benchmarkApi.importReference(file.name, report, tokenRef.current);
    } catch (e) {
      setImportError(why(e));
      return;
    }
    setCompareWith('reference');
    await refresh();
  };

  const remove = async (r: { id: string; model: string; vae: string; lm?: BenchLm | null; startedAt: number }) => {
    if (!window.confirm(`${t('benchDeleteConfirm')}\n${day(r.startedAt)} · ${runLabel(r)}`)) return;
    setHistoryError(null);
    try {
      await benchmarkApi.remove(r.id, tokenRef.current);
    } catch (e) {
      // Deleted already, in another tab: the list read again no longer has it.
      if (!(e instanceof RequestError && e.status === 404)) { setHistoryError(why(e)); return; }
    }
    if (latest?.id === r.id) setLatest(null); // refresh() shows the one before
    if (compareWith === r.id) setCompareWith('reference');
    await refresh();
  };

  const download = async (id: string) => {
    const r = await loadRun(id);
    if (!r) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `studio-benchmark-${id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const comparedById = (id: string): Compared | null => {
    if (compareWith === 'reference') {
      const s = state?.reference?.songs.find((x) => x.id === id);
      return s ? { seconds: s.seconds, speed: s.speed, audioSeconds: s.audioSeconds, firstAudioSeconds: s.firstAudioSeconds ?? null, peakVramMib: null } : null;
    }
    const s = compareRun?.songs.find((x) => x.id === id && x.status === 'ok');
    return s ? { seconds: s.seconds!, speed: s.speed!, audioSeconds: s.audioSeconds!, peakVramMib: s.peakVramMib } : null;
  };
  const comparedMean = compareWith === 'reference'
    ? {
      seconds: state?.reference?.summary.meanSeconds, speed: state?.reference?.summary.speed, peak: state?.reference?.summary.peakVramMib,
      firstAudio: median((state?.reference?.songs ?? []).map((x) => x.firstAudioSeconds).filter((v): v is number => typeof v === 'number')),
    }
    : { seconds: compareRun?.summary?.meanSeconds, speed: compareRun?.summary?.meanSpeed, peak: compareRun?.summary?.peakVramMib, firstAudio: null };

  const reference = state?.reference ?? null;
  const pastRuns = (state?.runs ?? []).filter((r) => r.id !== latest?.id);

  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('benchIntro')}</p>

      {/* What is measured */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
        {[
          [t('benchCard'), card ? `${card.name} · ${card.vram} GB` : '—'],
          [t('benchModel'), model ? getModelDisplayName(model) : '—'],
          [t('benchVae'), vae === 'scragvae' ? 'ScragVAE' : vae ? t('vaeOfficial') : '—'],
          [t('benchSettings'), settings ? `${settings.inferenceSteps} steps · CFG ${settings.guidanceScale} · shift ${settings.shift}` : '—'],
        ].map(([label, value]) => (
          <div key={label} className="bg-zinc-100 dark:bg-white/[0.02] border border-zinc-200 dark:border-white/5 rounded-xl px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>
            <div className="text-sm font-medium text-zinc-900 dark:text-white truncate">{value}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Songs and Run */}
        <div className="bg-zinc-100 dark:bg-white/[0.02] border border-zinc-200 dark:border-white/5 rounded-xl p-3 space-y-2">
          <h3 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{t('benchSongs')}</h3>
          {(state?.suite ?? []).map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox" data-testid={`bench-song-${s.id}`} disabled={running}
                checked={!!picked?.includes(s.id)}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...(p ?? []), s.id] : (p ?? []).filter((x) => x !== s.id)))}
              />
              <span className="font-mono text-zinc-500">{s.id}</span>
              <span className="uppercase text-zinc-500 w-6">{s.language ?? '—'}</span>
              <span className="truncate">{s.kind === 'instrumental' ? `${t('benchInstrumental')} · ` : ''}{s.caption}</span>
            </label>
          ))}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <label className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400" title={t('benchPassesHint')}>
              {t('benchPasses')}
              <select
                data-testid="bench-repeats" value={repeats} disabled={running}
                onChange={(e) => setRepeats(Number(e.target.value))}
                className="bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-1.5 py-1 text-xs text-zinc-900 dark:text-white"
              >
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            {!running ? (
              <button
                type="button" data-testid="bench-run" onClick={run} disabled={!connected || !settings || !picked?.length}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-pink-600 hover:bg-pink-700 text-white disabled:opacity-40"
              >
                <Play size={12} /> {t('benchRun')}
              </button>
            ) : state?.stopping ? (
              <span role="status" data-testid="bench-stopping" className="text-xs text-amber-600 dark:text-amber-400">{t('benchStopping')}</span>
            ) : (
              <button type="button" data-testid="bench-stop" onClick={stop} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-red-600 hover:bg-red-700 text-white">
                <Square size={12} /> {t('benchStop')}
              </button>
            )}
            {running && state?.current && (
              <span className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                <Loader2 size={12} className="animate-spin" />
                {fillTemplate(t('benchProgress'), { n: String(Math.min(state.current.songs.length + 1, state.current.total)), total: String(state.current.total) })}
              </span>
            )}
          </div>
          {running && state?.current && (
            <div className="h-1 rounded bg-zinc-100 dark:bg-white/5 overflow-hidden">
              <div className="h-full bg-pink-500 transition-all" style={{ width: `${(state.current.songs.length / Math.max(1, state.current.total)) * 100}%` }} />
            </div>
          )}
          <p className="text-[10px] text-zinc-500">{t('benchWaitHint')}</p>
          {error && <p role="alert" className="text-[11px] text-red-600 dark:text-red-400">{error}</p>}
        </div>

        {/* Reference */}
        <div className="bg-zinc-100 dark:bg-white/[0.02] border border-zinc-200 dark:border-white/5 rounded-xl p-3 space-y-2">
          <h3 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{t('benchReference')}</h3>
          {reference ? (
            <div className="text-xs text-zinc-700 dark:text-zinc-300 space-y-0.5">
              <div className="font-medium text-zinc-900 dark:text-white">{reference.label}</div>
              <div className="text-zinc-500">{reference.card?.name ?? ''}{reference.finishedAt ? ` · ${day(reference.finishedAt * 1000)}` : ''}</div>
              <div>{t('benchMean')} : {s1(reference.summary.meanSeconds)} s · {x2(reference.summary.speed)} · {gib(reference.summary.peakVramMib)}</div>
              {(() => {
                const fa = median(reference.songs.map((x) => x.firstAudioSeconds).filter((v): v is number => typeof v === 'number'));
                return fa === null ? null : (
                  <div data-testid="bench-ref-first-audio" className={FIRST_AUDIO}>{t('benchFirstAudio')} : {s1(fa)} s</div>
                );
              })()}
            </div>
          ) : (
            <p className="text-xs text-zinc-500">{t('benchNoReference')}</p>
          )}
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-white/5 hover:bg-zinc-200 dark:hover:bg-white/10 text-zinc-800 dark:text-zinc-200 cursor-pointer">
            <Upload size={12} /> {t('benchImport')}
            <input
              type="file" accept=".json,application/json" data-testid="bench-import" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void importReport(f); e.target.value = ''; }}
            />
          </label>
          {importError && <p role="alert" data-testid="bench-import-error" className="text-[11px] text-red-600 dark:text-red-400">{t('benchImportFailed')} {importError}</p>}
        </div>
      </div>

      {/* Latest run against the comparison */}
      {latest && (
        <div className="bg-zinc-100 dark:bg-white/[0.02] border border-zinc-200 dark:border-white/5 rounded-xl p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Gauge size={14} className="text-pink-600 dark:text-pink-400" />
            <span data-testid="bench-latest-title" className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
              {runLabel(latest)} · {day(latest.startedAt)}
              {latest.status !== 'complete' ? ` · ${t(latest.status === 'running' ? 'benchStatusRunning' : 'benchStatusStopped')}` : ''}
            </span>
            {(latest.repeats ?? 1) > 1 && (
              <span data-testid="bench-run-repeats" className="text-xs text-zinc-500">{t('benchPasses')} : {latest.repeats}</span>
            )}
            <span className="ml-auto text-xs text-zinc-500">{t('benchCompareWith')}</span>
            <select
              value={compareWith} onChange={(e) => setCompareWith(e.target.value)}
              className="bg-zinc-50 dark:bg-black/20 border border-zinc-200 dark:border-white/10 rounded-lg px-2 py-1 text-xs text-zinc-900 dark:text-white"
            >
              <option value="reference" disabled={!reference}>{reference ? reference.label : t('benchReference')}</option>
              {pastRuns.map((r) => <option key={r.id} value={r.id}>{runLabel(r)} · {day(r.startedAt)}</option>)}
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-auto text-xs [&_td]:px-1.5 [&_th]:px-1.5 [&_td:not(:first-child)]:whitespace-nowrap">
              <thead>
                <tr className="text-zinc-500 text-left">
                  <th className="py-1 pr-2">{t('benchSong')}</th>
                  <th className="py-1 pr-2 text-right">{t('benchLength')}</th>
                  <th className="py-1 pr-2 text-right">{t('benchTime')}</th>
                  <th className="py-1 pr-2 text-right">{t('benchSpeed')}</th>
                  <th className="py-1 pr-2 text-right">{t('benchPeakVram')}</th>
                  <th className="py-1 pr-2 text-right border-l border-zinc-200 dark:border-white/5 pl-2">{t('benchTime')} ↔</th>
                  <th className="py-1 pr-2 text-right">{t('benchSpeed')} ↔</th>
                  <th className="py-1 pr-2 text-right">{t('benchPeakVramRef')}</th>
                  <th className={`py-1 pr-2 text-right ${FIRST_AUDIO}`}>{t('benchFirstAudio')}</th>
                  <th className="py-1 text-right">{t('benchGap')}</th>
                </tr>
              </thead>
              <tbody>
                {latest.songs.map((s) => {
                  const other = comparedById(s.id);
                  const g = s.status === 'ok' ? gap(s.speed, other?.speed) : null;
                  return (
                    <tr key={s.id} data-testid={`bench-row-${s.id}`} className="border-t border-zinc-200 dark:border-white/5 text-zinc-700 dark:text-zinc-300">
                      <td className="py-1 pr-2">
                        <span className="font-mono text-zinc-500">{s.id}</span> <span className="uppercase">{s.language ?? t('benchInstrumental')}</span>
                        {s.passes && s.passes.length > 1 && (() => {
                          const okCount = s.passes.filter((p) => p.status === 'ok').length;
                          const errors = s.passes.filter((p) => p.status === 'failed').map((p) => p.error || '?');
                          return (
                            <span
                              data-testid={`bench-passes-${s.id}`} title={errors.join('\n') || undefined}
                              className={`ml-1.5 text-[10px] ${okCount < s.passes.length ? 'text-amber-700 dark:text-amber-400' : 'text-zinc-500'}`}
                            >{okCount}/{s.passes.length}</span>
                          );
                        })()}
                      </td>
                      {s.status === 'ok' ? (
                        <>
                          <td className="py-1 pr-2 text-right">{s1(s.audioSeconds)} s</td>
                          <td className="py-1 pr-2 text-right">{s1(s.seconds)} s</td>
                          <td className="py-1 pr-2 text-right font-medium text-zinc-900 dark:text-white">{x2(s.speed)}</td>
                          <td className="py-1 pr-2 text-right">{gib(s.peakVramMib)}</td>
                        </>
                      ) : (
                        <td colSpan={4} className="py-1 pr-2 text-right text-red-600 dark:text-red-400" title={s.error}>{t('benchFailed')}{s.error ? ` : ${s.error}` : ''}</td>
                      )}
                      <td className="py-1 pr-2 text-right border-l border-zinc-200 dark:border-white/5 pl-2">{other ? `${s1(other.seconds)} s` : '—'}</td>
                      <td className="py-1 pr-2 text-right">{other ? x2(other.speed) : '—'}</td>
                      <td className="py-1 pr-2 text-right">{gib(other?.peakVramMib ?? null)}</td>
                      <td data-testid="bench-first-audio" className={`py-1 pr-2 text-right ${FIRST_AUDIO}`}>{typeof other?.firstAudioSeconds === 'number' ? `${s1(other.firstAudioSeconds)} s` : '—'}</td>
                      <td className={`py-1 text-right font-medium ${gapClass(g)}`}>{gapText(g)}</td>
                    </tr>
                  );
                })}
                {latest.summary && (
                  <tr className="border-t border-zinc-200 dark:border-white/10 text-zinc-800 dark:text-zinc-200 font-semibold">
                    <td className="py-1 pr-2">{t('benchMean')}</td>
                    <td className="py-1 pr-2" />
                    <td className="py-1 pr-2 text-right">{s1(latest.summary.meanSeconds)} s</td>
                    <td className="py-1 pr-2 text-right">{x2(latest.summary.meanSpeed)}</td>
                    <td className="py-1 pr-2 text-right">{gib(latest.summary.peakVramMib)}</td>
                    <td className="py-1 pr-2 text-right border-l border-zinc-200 dark:border-white/5 pl-2">{typeof comparedMean.seconds === 'number' ? `${s1(comparedMean.seconds)} s` : '—'}</td>
                    <td className="py-1 pr-2 text-right">{x2(comparedMean.speed ?? null)}</td>
                    <td data-testid="bench-peak-mean-ref" className="py-1 pr-2 text-right">{gib(comparedMean.peak ?? null)}</td>
                    <td data-testid="bench-first-audio-mean" className={`py-1 pr-2 text-right ${FIRST_AUDIO}`}>{typeof comparedMean.firstAudio === 'number' ? `${s1(comparedMean.firstAudio)} s` : '—'}</td>
                    {(() => {
                      const g = gap(latest.summary.meanSpeed ?? undefined, comparedMean.speed ?? undefined);
                      return <td data-testid="bench-gap-mean" className={`py-1 text-right ${gapClass(g)}`}>{gapText(g)}</td>;
                    })()}
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Where the time of each song goes */}
          {latest.songs.some((x) => x.stages) && (() => {
            const labels = [t('benchStageLm'), t('benchStageDit'), t('benchStageVae'), t('benchStageOther')];
            const refStages = (id: string) => (compareWith === 'reference' ? state?.reference?.songs.find((x) => x.id === id) : undefined);
            const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
            // Flash's stages overlap: their sum is longer than its time, and sets the scale when it is the longest.
            const scale = Math.max(1, ...latest.songs.map((x) => x.seconds ?? 0), ...latest.songs.map((x) => refStages(x.id)?.seconds ?? 0),
              ...latest.songs.map((x) => sum(stageParts(refStages(x.id)?.stages))));
            const bar = (parts: number[], dim: boolean) => (
              <div className="flex h-2 w-full rounded bg-zinc-100 dark:bg-white/5 overflow-hidden">
                {parts.map((v, i) => v > 0 && (
                  <div key={i} className={`${STAGE_STYLE[i].bar} ${dim ? 'opacity-50' : ''}`} style={{ width: `${(v / scale) * 100}%` }} title={`${labels[i]} ${s1(v)} s`} />
                ))}
              </div>
            );
            const numbers = (parts: number[]) => (
              <span className="flex flex-wrap gap-x-3">
                {parts.map((v, i) => v > 0 && <span key={i} className={STAGE_STYLE[i].className}>{labels[i]} {s1(v)} s</span>)}
              </span>
            );
            return (
              <div className="pt-2 space-y-2">
                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                  <span className="font-semibold text-zinc-700 dark:text-zinc-300">{t('benchStages')}</span>
                  {labels.map((l, i) => (
                    <span key={l} className="flex items-center gap-1 text-zinc-600 dark:text-zinc-400"><span className={`inline-block w-2 h-2 rounded-sm ${STAGE_STYLE[i].bar}`} />{l}</span>
                  ))}
                </div>
                {latest.songs.filter((x) => x.status === 'ok').map((x) => {
                  const ref = refStages(x.id);
                  return (
                    <div key={x.id} className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-0.5 text-[11px] items-center">
                      <span className="font-mono text-zinc-500">{x.id} {x.language ?? ''}</span>
                      <div data-testid={`bench-stages-${x.id}`} className="space-y-0.5">
                        {bar(stageParts(x.stages, x.seconds), false)}
                        {numbers(stageParts(x.stages, x.seconds))}
                      </div>
                      {ref?.stages && (
                        <>
                          <span className="text-zinc-500">Flash</span>
                          <div data-testid={`bench-stages-ref-${x.id}`} className="space-y-0.5">
                            {bar(stageParts(ref.stages), true)}
                            <span className="flex flex-wrap gap-x-3">
                              {numbers(stageParts(ref.stages))}
                              {typeof ref.firstAudioSeconds === 'number' && <span className={FIRST_AUDIO}>{t('benchFirstAudio')} {s1(ref.firstAudioSeconds)} s</span>}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
                {compareWith === 'reference' && state?.reference?.songs.some((x) => x.stages) && (
                  <p className="text-[10px] text-zinc-500">{t('benchStagesFlashNote')}</p>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Past runs */}
      <div className="bg-zinc-100 dark:bg-white/[0.02] border border-zinc-200 dark:border-white/5 rounded-xl p-3 space-y-1">
        <h3 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{t('benchHistory')}</h3>
        {(state?.runs ?? []).length === 0 && <p className="text-xs text-zinc-500">{t('benchNoRun')}</p>}
        {(state?.runs ?? []).map((r) => (
          <div key={r.id} data-testid={`bench-history-${r.id}`} className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
            <button type="button" className="hover:text-pink-600 dark:hover:text-pink-400 text-left" onClick={() => { void loadRun(r.id).then((x) => x && setLatest(x)); }}>
              {day(r.startedAt)} · {runLabel(r)}
            </button>
            <span className="text-zinc-500">{r.summary ? `${x2(r.summary.meanSpeed)} · ${r.summary.succeeded}/${r.summary.attempted}` : ''}</span>
            {r.status !== 'complete' && <span className="text-zinc-500">({t(r.status === 'running' ? 'benchStatusRunning' : 'benchStatusStopped')})</span>}
            <button type="button" onClick={() => { void download(r.id); }} className="ml-auto flex items-center gap-1 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
              <Download size={11} /> {t('benchDownload')}
            </button>
            {r.status !== 'running' && (
              <button type="button" data-testid={`bench-delete-${r.id}`} onClick={() => { void remove(r); }} title={t('delete')} aria-label={t('delete')} className="p-1 text-zinc-500 hover:text-red-600 dark:hover:text-red-400">
                <Trash2 size={12} />
              </button>
            )}
          </div>
        ))}
        {historyError && <p role="alert" className="text-[11px] text-red-600 dark:text-red-400">{historyError}</p>}
      </div>
    </div>
  );
};
