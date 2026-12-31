// The settings of the Create tab, kept on the server. The tab comes and goes with the page shown, these requests outlive it: what a
// closing tab sends is waited for by the next read, and what could not be sent is kept and sent with the next request.
import { settingsApi } from './api';

type Settings = Record<string, unknown>;

/** What the server has not confirmed yet, by account. */
const unsent = new Map<string, Settings>();
/** The last write, whatever its end. */
let writing: Promise<void> = Promise.resolve();

/** Sends the settings that changed, only those: the server keeps the others, which another tab may have changed. */
export function saveSettings(changed: Settings, token: string): Promise<void> {
  unsent.set(token, { ...unsent.get(token), ...changed });
  writing = writing.then(async () => {
    const batch = { ...unsent.get(token) };
    if (Object.keys(batch).length === 0) return;
    try {
      await settingsApi.save(batch, token);
      const left = { ...unsent.get(token) };
      for (const key of Object.keys(batch)) if (Object.is(left[key], batch[key])) delete left[key];
      unsent.set(token, left);
    } catch { /* kept for the next request */ }
  });
  return writing;
}

/** What the server holds, with what it was not told yet. Fails when the server cannot be read: nothing is known then. */
export async function loadSettings(token: string): Promise<Settings> {
  await writing;
  const saved = await settingsApi.get(token);
  const waiting = unsent.get(token) ?? {};
  if (Object.keys(waiting).length > 0) void saveSettings({}, token);
  return { ...saved, ...waiting };
}

/** For the tests: each starts with nothing waiting. */
export function forgetUnsentSettings(): void {
  unsent.clear();
}
