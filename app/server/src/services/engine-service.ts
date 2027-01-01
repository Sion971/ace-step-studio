/**
 * The engine's models, its LoRA and the audio analysis, through its JSON routes (ACE-Step-1.5/acestep/studio_api).
 *
 * They replace the engine page: 15 of its components read by their number and all sent back to its "Initialize" button, the
 * LoRA buttons, and "Analyze". The page kept its start values, so a reload undid what an earlier one had changed; the engine
 * now holds the settings it runs with, and a reload names only what changes.
 */
import { config } from '../config/index.js';
import { engineFetch } from './engine-door.js';
import { EngineRefusal } from './engine-error.js';
import { engineDetail, runEngineTask } from './engine-task.js';
import { withKeptVae } from './vae-choice.js';

/** SETTINGS in acestep/studio_api/service.py. */
export interface EngineSettings {
  config_path: string;
  device: string;
  init_llm: boolean;
  lm_model_path: string;
  backend: string;
  use_flash_attention: boolean;
  offload_to_cpu: boolean;
  offload_dit_to_cpu: boolean;
  compile_model: boolean;
  quantization: boolean;
  mlx_dit: boolean;
  vae_checkpoint: string;
}

/** What the engine understood of a song (run_analysis in acestep/studio_api/analysis.py). */
export interface EngineAnalysis {
  understood: boolean;
  status: string;
  caption: string;
  lyrics: string;
  bpm: number | null;
  duration: number | null;
  key_scale: string;
  language: string;
  time_signature: string;
}

/** One quick call to a JSON route of the engine; throws its reason when it refuses. */
export async function callEngine<T>(route: string, body?: object): Promise<T> {
  const response = await engineFetch(route, body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new (response.status < 500 ? EngineRefusal : Error)(await engineDetail(response));
  return await response.json() as T;
}

/** The settings the engine runs with. */
export const readEngineSettings = (): Promise<EngineSettings> => callEngine('/v1/studio/service');

/**
 * Loads the engine's models again with these changes, the rest as it runs (and the VAE kept by the Studio). Returns the
 * engine's status; throws its message when the model did not load. The one way in for a model, quantization or VAE change.
 */
export async function reloadEngine(changes: Partial<EngineSettings>, pollMs?: number): Promise<string> {
  const { status } = await runEngineTask<{ status: string }>('/v1/studio/service', withKeptVae(changes), {
    apiUrl: config.acestep.apiUrl, what: 'model change', pollMs,
  });
  return status;
}

const lora = async (action: string, body: object): Promise<string> =>
  (await callEngine<{ message: string }>(`/v1/studio/lora/${action}`, body)).message;

/** The LoRA actions. Each returns what the engine says, a refusal included ("❌ …", read by lora-engine-status.ts). */
export const engineLora = {
  load: (path: string) => lora('load', { path }),
  unload: () => lora('unload', {}),
  setScale: (scale: number) => lora('scale', { scale }),
  setEnabled: (enabled: boolean) => lora('enabled', { enabled }),
};

/** What the engine understands of an audio file of this machine. */
export const analyzeWithEngine = (path: string, pollMs?: number): Promise<EngineAnalysis> =>
  runEngineTask<EngineAnalysis>('/v1/studio/analyze', { path }, { apiUrl: config.acestep.apiUrl, what: 'analysis', pollMs });
