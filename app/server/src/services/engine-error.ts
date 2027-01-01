// services/engine-error.ts: what the interface shows when a call to the engine fails.

/** The engine refused what it was sent (4xx): the request is wrong, nothing is broken. */
export class EngineRefusal extends Error {}

/** The status to answer an error of the engine with. */
export const engineErrorStatus = (error: unknown): number => (error instanceof EngineRefusal ? 400 : 500);

/** The message of an error (an Error, or an object with a message), cut when it is very long. */
export function engineErrorMessage(error: unknown, fallback: string): string {
  let message: string | undefined;
  if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === 'object' && error !== null) {
    const m = (error as { message?: unknown }).message;
    if (typeof m === 'string') message = m;
  }
  message = message?.trim();
  if (!message) return fallback;
  return message.length > 600 ? message.slice(0, 600) + '…' : message;
}

const ENGINE_DOWN = /connection errored out|fetch failed|econnrefused|econnreset|socket hang up|failed to connect|enotfound/i;

/**
 * The engine is stopped on purpose while a LoRA trains ("Free VRAM") and restarts when training ends. A call made in
 * the meantime fails with "fetch failed", which tells the user nothing. Returns a clear message when the error looks
 * like an unreachable engine, null otherwise.
 */
export function engineDownMessage(error: unknown): string | null {
  let text = '';
  if (error instanceof Error) {
    text = `${error.message} ${String((error as { cause?: { code?: unknown } }).cause?.code ?? '')}`;
  } else if (typeof error === 'object' && error !== null) {
    const m = (error as { message?: unknown }).message;
    if (typeof m === 'string') text = m;
  } else if (typeof error === 'string') {
    text = error;
  }
  if (!ENGINE_DOWN.test(text)) return null;
  return 'The engine is not reachable. It is stopped while a LoRA trains and restarts by itself when training ends '
    + '(or use "Restart the server" in the Train tab). Wait for it to be ready, then try again.';
}
