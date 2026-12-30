// services/request.ts: one JSON request to the Studio's server, and what it answers when it refuses.

/** The server refused. A server that does not answer is fetch's own error (a TypeError). */
export class RequestError extends Error {
  code?: string;
  /** For 'disk_full' (utils/diskFull.ts). */
  neededBytes?: number;
  freeBytes?: number;
  constructor(readonly status: number, body: { error?: string; message?: string; code?: string; neededBytes?: number; freeBytes?: number } | null) {
    super(body?.error || body?.message || `HTTP ${status}`);
    this.code = body?.code;
    this.neededBytes = body?.neededBytes;
    this.freeBytes = body?.freeBytes;
  }
}

export interface RequestOptions { method?: string; body?: unknown; token?: string | null; signal?: AbortSignal }

export async function request<T>(route: string, { method = 'GET', body, token, signal }: RequestOptions = {}): Promise<T> {
  const response = await fetch(route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'include',
    signal,
  });
  if (!response.ok) throw new RequestError(response.status, await response.json().catch(() => null));
  return await response.json() as T;
}
