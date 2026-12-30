// services/modelsApi.ts
//
// What the page asks the server about the models and the machine (routes/models.ts and routes/machine.ts). The one door: a test
// (modelsApi.test.ts) refuses these addresses anywhere else.
import type { EngineStatus } from './engineStatus';

export interface ListedModel { name: string; is_active: boolean; is_preloaded: boolean; is_custom?: boolean }
export interface ModelList { models: ListedModel[]; lm_models: { name: string; is_preloaded: boolean }[] }

export interface MachineInfo {
  gpu?: string; vram_total?: number; vram_used?: number; gpu_util?: number; gpu_temp?: number; gpu_backend?: string;
  ram_total?: number; ram_used?: number; cpu_cores?: number; cpu_util?: number;
}

export interface SwitchRequest { model: string; lmModel?: string; lmBackend?: string; vae?: string }
/** `lora`: what became of the LoRA that was loaded (reapplyLoraAfterReload, services/lora-state.ts of the server). */
export type SwitchResult = { ok: true; lora?: string } | { ok: false; reason: string };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
const usual: Fetch = (input, init) => fetch(input, init); // read at each call: the tests replace it

async function get<T>(route: string, signal: AbortSignal | undefined, fetchFn: Fetch): Promise<T> {
  const response = await fetchFn(`/api/generate/${route}`, signal && { signal });
  if (!response.ok) throw new Error(`/api/generate/${route}: HTTP ${response.status}`);
  return await response.json() as T;
}

/** Follows the server's `data: {...}` events. True only when "done" comes: a stream cut before is not a success. */
async function followDownload(response: Response, onPercent: (percent: number) => void): Promise<boolean> {
  if (!response.ok || !response.body) return false;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let done = false;
  let failed = false;
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    let event: { status?: string; message?: string };
    try { event = JSON.parse(line.slice(5)); } catch { return; }
    if (event.status === 'done') done = true;
    else if (event.status === 'error') failed = true;
    else if (typeof event.message === 'string') {
      const percent = event.message.match(/(\d{1,3})%/);
      if (percent) onPercent(Math.min(100, Number(percent[1])));
    }
  };
  while (!done && !failed) {
    const { done: finished, value } = await reader.read();
    if (value) {
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      lines.forEach(handle);
    }
    if (finished) break;
  }
  if (pending) handle(pending);
  return done && !failed;
}

export const modelsApi = {
  list: (signal?: AbortSignal, fetchFn = usual) => get<ModelList>('models', signal, fetchFn),
  /** For watchEngine, which tells a server that refuses from one that is not there. */
  statusResponse: (signal: AbortSignal) => usual('/api/generate/model-status', { signal }),
  /** For one reading; to follow the engine, watchEngine (engineStatus.ts). */
  status: (signal?: AbortSignal, fetchFn = usual) => get<EngineStatus>('model-status', signal, fetchFn),
  machine: (signal?: AbortSignal, fetchFn = usual) => get<MachineInfo>('system-info', signal, fetchFn),
  /** The answer as it is: it is a 503 until the engine has told its limits (watchEngineLimits). */
  limits: () => usual('/api/generate/limits'),
  downloads: () => get<{ downloads?: { model: string; percent: number | null }[] }>('download-status', undefined, usual),

  /** Downloads a model; whether it is there at the end. */
  async download(model: string, token: string, onPercent: (percent: number) => void, fetchFn: Fetch = usual): Promise<boolean> {
    try {
      const response = await fetchFn(`/api/generate/download-model?model=${encodeURIComponent(model)}`, { headers: { Authorization: `Bearer ${token}` } });
      return await followDownload(response, onPercent);
    } catch {
      return false;
    }
  },

  /** Loads another model, language model or VAE in the engine. Never throws: the reason is in the answer. */
  async switchTo(request: SwitchRequest, token: string, fetchFn: Fetch = usual): Promise<SwitchResult> {
    try {
      const response = await fetchFn('/api/generate/switch-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(request),
      });
      const data = (await response.json().catch(() => ({}))) as { success?: boolean; error?: string; lora?: string };
      return data.success ? { ok: true, lora: data.lora } : { ok: false, reason: data.error || `HTTP ${response.status}` };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  },
};
