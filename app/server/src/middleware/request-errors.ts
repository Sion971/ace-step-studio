// middleware/request-errors.ts: the last word on a request that failed. One that is wrong (malformed JSON, too large) is told so, with the
// status Express gives it; anything else is a failure of the server, whose details stay in its log.
import type { ErrorRequestHandler } from 'express';

const SAID: Record<string, string> = {
  'entity.parse.failed': 'This request cannot be read (malformed JSON).',
  'entity.too.large': 'This request is too large.',
};

const SAID_BY_STATUS: Record<number, string> = { 404: 'Not found.', 416: 'This part of the file does not exist.' };

interface RequestError extends Error { status?: number; type?: string; expose?: boolean; headers?: Record<string, string> }

export const requestErrors: ErrorRequestHandler = (error: RequestError, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  // `type`: Express reading the request; `expose`: Express sending a file.
  if ((error.type || error.expose) && error.status && error.status >= 400 && error.status < 500) {
    if (error.headers) res.set(error.headers); // Content-Range: the length of the file
    res.status(error.status).json({ error: SAID[error.type ?? ''] ?? SAID_BY_STATUS[error.status] ?? 'Bad request' });
    return;
  }
  if (error instanceof URIError) { // "/songs/%"
    res.status(400).json({ error: 'This address cannot be read.' });
    return;
  }
  console.error('Unhandled error:', error);
  res.status(500).json({ error: 'Internal server error' });
};
