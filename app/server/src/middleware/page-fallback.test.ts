// @vitest-environment node
import express from 'express';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { pageFallback } from './page-fallback.js';

// A song whose file was gone got the page, with "200 OK": its download saved that page under the song's name.
it('a file that is not there is a 404, an address of the page is the page', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'page-'));
  writeFileSync(path.join(dir, 'index.html'), '<title>Studio</title>');
  const app = express();
  app.use('/audio', express.static(dir));
  app.get('*', pageFallback(path.join(dir, 'index.html')));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const status = async (url: string) => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`)).status;
  try {
    for (const gone of ['/audio/u/gone.flac', '/api/nothing', '/assets/old-chunk.js', '/editor/x.js']) expect([gone, await status(gone)]).toEqual([gone, 404]);
    for (const page of ['/', '/library', '/song/12', '/audiobook']) expect([page, await status(page)]).toEqual([page, 200]);
  } finally {
    server.close();
  }
});
