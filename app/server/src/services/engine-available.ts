import { engineFetch } from './engine-door.js';

/** True when the engine answers on its JSON routes (it mounts them, /health among them, once its models are loaded). */
export async function isEngineAvailable(): Promise<boolean> {
  try {
    return (await engineFetch('/health', { signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
}
