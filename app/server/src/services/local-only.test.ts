// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import express from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
import { isLanMode, listenHost, isLocalHost, localHostGuard } from './local-only.js';

describe('LAN mode', () => {
  it('is off unless STUDIO_LAN asks for it', () => {
    expect(isLanMode({})).toBe(false);
    expect(isLanMode({ STUDIO_LAN: '0' })).toBe(false);
    expect(isLanMode({ STUDIO_LAN: '1' })).toBe(true);
    expect(isLanMode({ STUDIO_LAN: 'true' })).toBe(true);
  });
  it('listens on this machine only, or on every interface in LAN mode', () => {
    expect(listenHost(false)).toBe('127.0.0.1');
    expect(listenHost(true)).toBe('0.0.0.0');
  });
});

describe('isLocalHost', () => {
  it('accepts the names of this machine, with or without a port', () => {
    for (const h of ['localhost', 'localhost:3001', '127.0.0.1:3001', '[::1]:3001', '[::1]', 'LOCALHOST:5173']) {
      expect(isLocalHost(h), h).toBe(true);
    }
  });
  it('refuses any other name: a site rebound to 127.0.0.1 keeps its own name in Host', () => {
    for (const h of [undefined, '', 'evil.example:3001', 'localhost.evil.example', '192.168.1.10:3001', '127.0.0.1.nip.io']) {
      expect(isLocalHost(h), String(h)).toBe(false);
    }
  });
});

let server: http.Server | null = null;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

async function get(lan: boolean, host: string): Promise<number> {
  const app = express();
  app.use(localHostGuard(lan));
  app.get('/api/auth/auto', (_req, res) => { res.json({ token: 't' }); });
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/api/auth/auto', headers: { Host: host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    }).on('error', reject);
  });
}

describe('localHostGuard', () => {
  it('serves a page opened on localhost', async () => {
    expect(await get(false, 'localhost:3001')).toBe(200);
  });
  it('refuses a request addressed to another name (DNS rebinding)', async () => {
    expect(await get(false, 'evil.example:3001')).toBe(403);
  });
  it('lets every name through in LAN mode, which the user turned on himself', async () => {
    expect(await get(true, '192.168.1.10:3001')).toBe(200);
  });
});
