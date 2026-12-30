// services/toolsApi.ts: the Tools tab's requests (routes/tools.ts and routes/benchmark.ts).
import { request } from './request';

export type ToolName = 'bf16' | 'merge' | 'bake';

export interface ToolStatus {
  status: 'idle' | 'running' | 'done' | 'error';
  error?: string;
  /** It never started. */
  refused?: boolean;
  lastEvent?: Record<string, unknown>;
  events?: Array<Record<string, unknown>>;
  cancelled?: boolean;
  elapsed?: number;
}

export interface ModelEntry { name: string; path: string; sizeMb: number; safetensorCount: number; isBf16: boolean }
export interface LoraEntry { name: string; path: string; sizeMb: number }

export const toolsApi = {
  models: (token: string | null) => request<{ models?: ModelEntry[]; checkpointsDir?: string }>('/api/tools/models', { token }),
  loras: (token: string | null) => request<{ loras?: LoraEntry[] }>('/api/tools/loras', { token }),
  status: (tool: ToolName, token: string | null) => request<ToolStatus>(`/api/tools/${tool}/status`, { token }),
  /** Forgets the run before, then starts. */
  async start(tool: ToolName, body: object, token: string | null): Promise<void> {
    await request(`/api/tools/${tool}/reset`, { method: 'POST', token }).catch(() => undefined);
    await request(`/api/tools/${tool}/start`, { method: 'POST', body, token });
  },
  stop: (tool: ToolName, token: string | null) => request(`/api/tools/${tool}/stop`, { method: 'POST', token }),
};

export interface SuiteSong { id: string; language: string | null; kind: string; caption: string }
export interface Stages { lmSeconds?: number; ditSeconds?: number; vaeSeconds?: number }
export interface SongResult { id: string; language: string | null; kind: string; status: 'ok' | 'failed'; error?: string; audioSeconds?: number; seconds?: number; speed?: number; peakVramMib?: number; stages?: Stages; passes?: { status: 'ok' | 'failed'; error?: string }[] }
export interface RunSummary { succeeded: number; attempted: number; meanSeconds: number | null; meanSpeed: number | null; audioSeconds: number; peakVramMib: number | null }
export interface BenchLm { model: string; backend: string }
export interface BenchRun { id: string; startedAt: number; status: 'running' | 'complete' | 'stopped'; model: string; vae: string; lm?: BenchLm | null; total: number; repeats?: number; songs: SongResult[]; summary?: RunSummary; settings: { inferenceSteps: number; guidanceScale: number; shift: number } }
export interface RunListing { id: string; startedAt: number; status: BenchRun['status']; model: string; vae: string; lm?: BenchLm | null; summary?: RunSummary }
export interface Reference { id: string; label: string; finishedAt: number | null; card: { name: string } | null; songs: { id: string; audioSeconds: number; seconds: number; speed: number; firstAudioSeconds?: number | null; stages?: Stages }[]; summary: { meanSeconds: number | null; speed: number | null; peakVramMib: number | null } }
export interface BenchState { running: boolean; stopping?: boolean; current: BenchRun | null; reference: Reference | null; runs: RunListing[]; suite: SuiteSong[] }

export const benchmarkApi = {
  state: (token: string | null) => request<BenchState>('/api/benchmark', { token }),
  run: async (id: string, token: string | null) => (await request<{ run: BenchRun }>(`/api/benchmark/runs/${id}`, { token })).run,
  remove: (id: string, token: string | null) => request(`/api/benchmark/runs/${id}`, { method: 'DELETE', token }),
  start: async (body: { model: string; songIds: string[]; settings: object; lm: BenchLm | null; repeats: number }, token: string | null) =>
    (await request<{ run: BenchRun }>('/api/benchmark/run', { method: 'POST', body, token })).run,
  stop: (token: string | null) => request('/api/benchmark/stop', { method: 'POST', token }),
  importReference: (fileName: string, report: unknown, token: string | null) => request('/api/benchmark/reference', { method: 'POST', body: { fileName, report }, token }),
};
