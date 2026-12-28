/**
 * Work the engine does for the Studio through its JSON routes (ACE-Step-1.5/acestep/studio_api): a song, a model to load, an
 * audio analysis. It lasts longer than an HTTP request may wait, so the engine starts a task and the Studio asks for it until
 * it is done.
 */

import { engineFetch } from './engine-door.js';
import { work } from './work.js';

export interface EngineTaskOptions {
  apiUrl: string;
  /** What the task is, for the messages: "generation", "model change"... */
  what: string;
  pollMs?: number;
  /** Unanswered requests in a row before giving up (an engine restarting answers again within a minute). */
  maxMissed?: number;
  fetchImpl?: typeof fetch;
}

/** Why the engine refused a request, in its own words when it gave some. */
export async function engineDetail(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  try {
    const parsed = JSON.parse(text) as { detail?: unknown };
    if (parsed && typeof parsed.detail === 'string') return parsed.detail;
  } catch {
    /* not JSON */
  }
  return text.slice(0, 300) || `HTTP ${response.status}`;
}

export async function runEngineTask<T>(route: string, body: object, options: EngineTaskOptions): Promise<T> {
  const held = work.begin('engine');
  try {
    return await followTask<T>(route, body, options);
  } finally {
    held.end();
  }
}

async function followTask<T>(route: string, body: object, options: EngineTaskOptions): Promise<T> {
  const { apiUrl, what } = options;
  const engine = { apiUrl, fetchImpl: options.fetchImpl };
  const pollMs = options.pollMs ?? 1000;
  const maxMissed = options.maxMissed ?? 60;
  const start = await engineFetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, engine);
  if (!start.ok) throw new Error(`The engine refused the ${what}: ${await engineDetail(start)}`);
  const { task_id: taskId } = await start.json() as { task_id: string };

  let missed = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, pollMs));
    let response: Response;
    try {
      response = await engineFetch(`/v1/studio/tasks/${taskId}`, {}, engine);
    } catch (error) {
      if (++missed >= maxMissed) {
        throw new Error(`The engine no longer answers (${(error as Error)?.message || error})`);
      }
      continue;
    }
    missed = 0;
    if (response.status === 404) throw new Error(`The engine lost the ${what} (it restarted?)`);
    if (!response.ok) throw new Error(`The engine could not report the ${what}: ${await engineDetail(response)}`);
    const task = await response.json() as { status: string; result?: T; error?: string };
    if (task.status === 'succeeded') return task.result as T; // an empty result is an answer too
    if (task.status === 'failed') throw new Error(task.error || `The ${what} failed`);
  }
}
