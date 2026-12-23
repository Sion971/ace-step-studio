// services/engine-door.ts
//
// The one way to call the engine. It listens on this computer without a password, so a web page open in the browser could
// reach it too: the Studio draws a key at each start, gives it to the engine by its environment (pipeline-manager.ts) and
// sends it with every request (acestep/studio_api/server.py, KeyDoor).
import { randomBytes } from 'node:crypto';
import { config } from '../config/index.js';

/** ACESTEP_API_KEY for an engine started elsewhere with its own key (ACESTEP_API_URL). */
export const ENGINE_KEY = process.env.ACESTEP_API_KEY || randomBytes(32).toString('hex');

/** `fetch` on an address of the engine, with the key. `apiUrl` and `fetchImpl` are for the tests. */
export function engineFetch(
  route: string, init: RequestInit = {}, { apiUrl = config.acestep.apiUrl, fetchImpl = fetch }: { apiUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<Response> {
  return fetchImpl(`${apiUrl}${route}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${ENGINE_KEY}` },
  });
}
