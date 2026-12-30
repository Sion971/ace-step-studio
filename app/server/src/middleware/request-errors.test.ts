// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { requestErrors } from './request-errors.js';

afterEach(() => { vi.restoreAllMocks(); });

it('a request that is wrong is told so; only what fails here is a failure of the server', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  app.use(express.json({ limit: 20 }));
  app.post('/', (req, res) => { if (req.body.fail) throw new Error('secret'); res.json({}); });
  app.get('/songs/:id', (_req, res) => { res.json({}); });
  app.use(requestErrors);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const send = async (body: string) => {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    return [r.status, (await r.json() as { error?: string }).error];
  };
  expect(await send('{"a":')).toEqual([400, 'This request cannot be read (malformed JSON).']);
  expect((await send(JSON.stringify({ a: 'x'.repeat(50) })))[0]).toBe(413);
  const bad = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/songs/%`);
  expect([bad.status, await bad.json()]).toEqual([400, { error: 'This address cannot be read.' }]);
  expect(log).not.toHaveBeenCalled();
  expect(await send('{"fail":1}')).toEqual([500, 'Internal server error']);
  server.close();
});
