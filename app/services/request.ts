// services/request.ts: one JSON request to the Studio's server, and what it answers when it refuses.

/** The server refused. A server that does not answer is fetch's own error (a TypeError). */
export class RequestError extends Error {
  /** What the server wrote, if it wrote something. */
  said?: string;
  code?: string;
  /** The cause, when `error` only says what failed. */
  details?: string;
  /** For 'disk_full' (utils/diskFull.ts). */
  neededBytes?: number;
  freeBytes?: number;
  constructor(readonly status: number, body: { error?: string; message?: string; details?: string; code?: string; neededBytes?: number; freeBytes?: number } | null) {
    super(body?.error || body?.message || `HTTP ${status}`);
    this.said = body?.error || body?.message;
    this.details = typeof body?.details === 'string' ? body.details : undefined;
    this.code = body?.code;
    this.neededBytes = body?.neededBytes;
    this.freeBytes = body?.freeBytes;
  }
}

export interface RequestOptions { method?: string; body?: unknown; token?: string | null; signal?: AbortSignal; /** Goes on when the page is closed (64 KB at most). */ keepalive?: boolean }

/** The answer as it comes: for a file, or for its headers. */
export async function send(route: string, { method = 'GET', body, token, signal, keepalive }: RequestOptions = {}): Promise<Response> {
  const response = await fetch(route, {
    method,
    // A form: the browser writes the type, with the boundary of its parts.
    headers: { ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    credentials: 'include',
    signal,
    ...(keepalive ? { keepalive } : {}),
  });
  if (!response.ok) throw new RequestError(response.status, await response.json().catch(() => null));
  return response;
}

export async function request<T>(route: string, options?: RequestOptions): Promise<T> {
  return await (await send(route, options)).json() as T;
}

/** The text of a failure that has no words of the server: an audio that is gone (audioApi.fileOf), or a server that does not
 *  answer, which each browser says its own way, in English. Null for the others. */
export function failureKey(error: unknown): 'audioFileGone' | 'notAudio' | 'audioKind' | 'networkError' | null {
  if (error instanceof RequestError) return error.code === 'file_gone' ? 'audioFileGone' : error.code === 'not_audio' ? 'notAudio' : error.code === 'audio_kind' ? 'audioKind' : null;
  return error instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(error.message) ? 'networkError' : null;
}

/** What a window shows of a failure: the texts of failureKey, the server's own words, or `refused` when it gave none. */
export function failureText(error: unknown, t: (key: 'audioFileGone' | 'notAudio' | 'audioKind' | 'networkError') => string, refused: string | ((status: number) => string)): string {
  const key = failureKey(error);
  if (key) return t(key);
  if (error instanceof RequestError) return error.said ?? (typeof refused === 'string' ? refused : refused(error.status));
  return error instanceof Error && error.message ? error.message : typeof refused === 'string' ? refused : refused(0);
}
