// The settings of the Create tab, kept on the server. The tab comes and goes with the page shown, these requests outlive it: what a
// closing tab sends is waited for by the next read, and what could not be sent is kept and sent with the next request.
import { settingsApi } from './api';

type Settings = Record<string, unknown>;

/** What the server has not confirmed yet, by account. */
const unsent = new Map<string, Settings>();
/** The last write, whatever its end. */
let writing: Promise<void> = Promise.resolve();

/** Given up after this long: a request without an answer would hold back the next ones, and Create with them. */
const ANSWER_MS = 3000;

async function answered<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const giveUp = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request(giveUp.signal), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { giveUp.abort(); reject(new Error('no answer')); }, ANSWER_MS);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

/** Sends what the server has not confirmed, and forgets it once it has. */
async function send(token: string): Promise<void> {
  const batch = { ...unsent.get(token) };
  if (Object.keys(batch).length === 0) return;
  try {
    await answered((signal) => settingsApi.save(batch, token, signal));
    const left = { ...unsent.get(token) };
    for (const key of Object.keys(batch)) if (Object.is(left[key], batch[key])) delete left[key];
    unsent.set(token, left);
  } catch { /* kept for the next request */ }
}

/** Sends the settings that changed, only those: the server keeps the others, which another tab may have changed. */
export function saveSettings(changed: Settings, token: string): Promise<void> {
  unsent.set(token, { ...unsent.get(token), ...changed });
  writing = writing.then(() => send(token));
  return writing;
}

/** The page is going away: sent now, without waiting for the write before. */
export function saveSettingsNow(changed: Settings, token: string): void {
  unsent.set(token, { ...unsent.get(token), ...changed });
  void send(token);
}

/** What the server holds, with what it was not told yet. Fails when the server cannot be read: nothing is known then. */
export async function loadSettings(token: string): Promise<Settings> {
  await writing;
  const saved = await answered((signal) => settingsApi.get(token, signal));
  const waiting = unsent.get(token) ?? {};
  if (Object.keys(waiting).length > 0) void saveSettings({}, token);
  return { ...saved, ...waiting };
}

/** For the tests: each starts with nothing waiting. */
export function forgetUnsentSettings(): void {
  unsent.clear();
  writing = Promise.resolve();
}
