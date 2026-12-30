// middleware/request-errors.ts: the last word on a request that failed. One that is wrong (malformed JSON, too large) is told so, with the
// status Express gives it; anything else is a failure of the server, whose details stay in its log.
import type { ErrorRequestHandler } from 'express';

const SAID: Record<string, string> = {
  'entity.parse.failed': 'This request cannot be read (malformed JSON).',
  'entity.too.large': 'This request is too large.',
};

export const requestErrors: ErrorRequestHandler = (error: Error & { status?: number; type?: string }, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  if (error.type && error.status && error.status >= 400 && error.status < 500) {
    res.status(error.status).json({ error: SAID[error.type] ?? 'Bad request' });
    return;
  }
  if (error instanceof URIError) { // "/songs/%"
    res.status(400).json({ error: 'This address cannot be read.' });
    return;
  }
  console.error('Unhandled error:', error);
  res.status(500).json({ error: 'Internal server error' });
};
