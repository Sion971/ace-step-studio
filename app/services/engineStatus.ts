// The state of the engine (GET /api/generate/model-status), asked once for the whole page. The sidebar, the Create panel and the
// training tab each had their own timer: three requests, each making the server ask the engine, and lights that could disagree.
import { modelsApi } from './modelsApi';

/** What the server answers. */
export interface EngineStatus {
  /** 'ready', or 'loading' / 'unloading' while the model changes. */
  state: string;
  model: string;
  progress?: string;
  connected: boolean;
  /** No engine runs nor is about to: it failed for good, or a training has the card. */
  stopped?: 'failed' | 'training';
  activeModel?: string;
  activeLmModel?: string;
  activeLmBackend?: 'pt' | 'vllm';
  activeVae?: string;
  offloadToCpu?: boolean;
  /** Feed-forward chunk size (2 by default). */
  chunkedFfn?: number;
  pinnedMemory?: boolean;
}

/** What to say of an engine that does not answer. */
export const engineAbsence = (stopped: EngineStatus['stopped']) =>
  stopped === 'failed' ? 'engineStoppedSeeTerminal' : stopped === 'training' ? 'enginePausedForTraining' : 'engineStarting';

/** Null: the Studio's server does not answer. */
type Listener = (status: EngineStatus | null) => void;

const EVERY_MS = 2000;
/** A request without an answer after this long is given up: the server counts as unreachable. */
const TIMEOUT_MS = 8000;

const listeners = new Map<Listener, { now: boolean }>();
interface Session { timer: ReturnType<typeof setInterval>; asking: boolean; last?: EngineStatus | null }
let session: Session | null = null;

function tell(listener: Listener, status: EngineStatus | null): void {
  try { listener(status); } catch (error) { console.error('[Engine status]', error); }
}

async function ask(mine: Session, first = false): Promise<void> {
  if (mine.asking) return; // a slow engine used to pile the requests up
  mine.asking = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let status: EngineStatus | null | undefined;
  try {
    const response = await modelsApi.statusResponse(controller.signal);
    status = response.ok ? await response.json() as EngineStatus : undefined;
  } catch {
    status = null;
  } finally {
    clearTimeout(timer);
    mine.asking = false;
  }
  if (session !== mine || status === undefined) return;
  mine.last = status;
  for (const [listener, { now }] of [...listeners]) if (!first || now) tell(listener, status);
}

/**
 * Calls `listener` at each reading, every 2 s, until the function returned is called. `now`: also at once, with the last state
 * known or a first reading.
 */
export function watchEngine(listener: Listener, { now = false }: { now?: boolean } = {}): () => void {
  listeners.set(listener, { now });
  if (!session) {
    const mine: Session = { asking: false, timer: setInterval(() => { void ask(mine); }, EVERY_MS) };
    session = mine;
  }
  if (now) {
    if (session.last !== undefined) tell(listener, session.last);
    else void ask(session, true);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && session) {
      clearInterval(session.timer);
      session = null;
    }
  };
}
