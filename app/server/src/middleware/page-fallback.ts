// middleware/page-fallback.ts: any address the server does not know is the page's own (/library, /song/...), except below the
// folders of files and requests: there, what is not found is a 404. The page came instead, with "200 OK".
import type { RequestHandler } from 'express';

const NOT_THE_PAGE = /^\/(api|audio|assets|editor)\//;

export const pageFallback = (indexHtml: string): RequestHandler => (req, res) => {
  if (NOT_THE_PAGE.test(req.path)) res.status(404).json({ error: 'Not found' });
  else res.sendFile(indexHtml);
};
