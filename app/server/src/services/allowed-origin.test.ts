// @vitest-environment node
import { describe, expect, it } from 'vitest';
import express from 'express';
import cors from 'cors';
import type { AddressInfo } from 'node:net';
import { isAllowedOrigin, originGuard } from './allowed-origin.js';

const here = { lan: false, development: true, frontendUrl: 'http://studio.example:5173' };

describe('the pages that may read the Studio', () => {
  it('those of this machine, on any port', () => {
    for (const o of ['http://localhost:3001', 'https://localhost', 'http://127.0.0.1:5173', 'http://[::1]:3001', here.frontendUrl]) {
      expect(isAllowedOrigin(o, here), o).toBe(true);
    }
  });

  it('not a site whose address only looks like it: it read the sign-in token', () => {
    for (const o of ['http://localhost.evil.com', 'http://evil-localhost.com', 'http://127.0.0.1.evil.com', 'http://192.168.1.5.evil.com',
      'http://10.evil.com', 'http://localhost@evil.com', 'null', 'file://localhost', 'nothing']) {
      for (const lan of [false, true]) expect(isAllowedOrigin(o, { ...here, lan }), `${o} ${lan}`).toBe(false);
    }
  });

  it('those of the local network in LAN mode only', () => {
    for (const o of ['http://192.168.1.5:3001', 'http://10.0.0.7:3001', 'http://172.16.0.2:3001']) {
      expect(isAllowedOrigin(o, { ...here, lan: true }), o).toBe(true);
      expect(isAllowedOrigin(o, here), o).toBe(false);
    }
    for (const o of ['http://8.8.8.8', 'http://172.32.0.1']) expect(isAllowedOrigin(o, { ...here, lan: true }), o).toBe(false);
  });

  it('a refused page gets 403 and nothing else, an allowed one its answer', async () => {
    const app = express().use(originGuard(here)).use(cors({ origin: true, credentials: true }));
    app.get('/auto', (_req, res) => { res.json({ token: 't' }); });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const ask = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/auto`, { headers });
    const refused = await ask({ Origin: 'http://localhost.evil.com' });
    expect([refused.status, refused.headers.get('access-control-allow-origin')]).toEqual([403, null]);
    expect(await refused.text()).not.toContain('token');
    const allowed = await ask({ Origin: 'http://localhost:5173' });
    expect([allowed.status, allowed.headers.get('access-control-allow-origin')]).toEqual([200, 'http://localhost:5173']);
    expect((await ask({})).status).toBe(200);
    server.close();
  });
});
