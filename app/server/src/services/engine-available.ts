import { config } from '../config/index.js';

/** True when the engine answers on its JSON routes (it mounts them, /health among them, once its models are loaded). */
export async function isEngineAvailable(): Promise<boolean> {
  try {
    return (await fetch(`${config.acestep.apiUrl}/health`, { signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
}
