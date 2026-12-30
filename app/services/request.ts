// services/request.ts: one JSON request to the Studio's server, and what it answers when it refuses.

/** The server refused. A server that does not answer is fetch's own error (a TypeError). */
export class RequestError extends Error {
  code?: string;
  /** The cause, when `error` only says what failed. */
  details?: string;
  /** For 'disk_full' (utils/diskFull.ts). */
  neededBytes?: number;
  freeBytes?: number;
  constructor(readonly status: number, body: { error?: string; message?: string; details?: string; code?: string; neededBytes?: number; freeBytes?: number } | null) {
    super(body?.error || body?.message || `HTTP ${status}`);
    this.details = typeof body?.details === 'string' ? body.details : undefined;
    this.code = body?.code;
    this.neededBytes = body?.neededBytes;
    this.freeBytes = body?.freeBytes;
  }
}

export interface RequestOptions { method?: string; body?: unknown; token?: string | null; signal?: AbortSignal }

export async function request<T>(route: string, { method = 'GET', body, token, signal }: RequestOptions = {}): Promise<T> {
  const response = await fetch(route, {
    method,
    // A form: the browser writes the type, with the boundary of its parts.
    headers: { ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    credentials: 'include',
    signal,
  });
  if (!response.ok) throw new RequestError(response.status, await response.json().catch(() => null));
  return await response.json() as T;
}
