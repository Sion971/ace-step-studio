/**
 * Generation through the engine's JSON route (ACE-Step-1.5/acestep/studio_api): named fields in, named results out.
 *
 * It replaces the engine page's button (/generation_wrapper through @gradio/client: 79 values in a fixed order, results read
 * by position). A generation lasts minutes, longer than an HTTP request may wait, so the engine starts a task and the Studio
 * asks for it until it is done.
 */

export interface EngineGenerationResult {
  audio_paths: string[];
  files: string[];
  generation_info: string;
  status: string;
  seed: string;
  lrcs: string[];
  scores: string[];
}

export interface RunOptions {
  apiUrl: string;
  pollMs?: number;
  /** Unanswered requests in a row before giving up (an engine restarting answers again within a minute). */
  maxMissed?: number;
  fetchImpl?: typeof fetch;
}

async function detail(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  try {
    const parsed = JSON.parse(text) as { detail?: unknown };
    if (parsed && typeof parsed.detail === 'string') return parsed.detail;
  } catch {
    /* not JSON */
  }
  return text.slice(0, 300) || `HTTP ${response.status}`;
}

export async function runEngineGeneration(body: Record<string, unknown>, options: RunOptions): Promise<EngineGenerationResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const pollMs = options.pollMs ?? 1000;
  const maxMissed = options.maxMissed ?? 60;
  const start = await fetchImpl(`${options.apiUrl}/v1/studio/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!start.ok) throw new Error(`The engine refused the generation: ${await detail(start)}`);
  const { task_id: taskId } = await start.json() as { task_id: string };

  let missed = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, pollMs));
    let response: Response;
    try {
      response = await fetchImpl(`${options.apiUrl}/v1/studio/generate/${taskId}`);
    } catch (error) {
      if (++missed >= maxMissed) {
        throw new Error(`The engine no longer answers (${(error as Error)?.message || error})`);
      }
      continue;
    }
    missed = 0;
    if (response.status === 404) throw new Error('The engine lost the generation (it restarted?)');
    if (!response.ok) throw new Error(`The engine could not report the generation: ${await detail(response)}`);
    const task = await response.json() as { status: string; result?: EngineGenerationResult; error?: string };
    if (task.status === 'succeeded' && task.result) return task.result;
    if (task.status === 'failed') throw new Error(task.error || 'The generation failed');
  }
}
