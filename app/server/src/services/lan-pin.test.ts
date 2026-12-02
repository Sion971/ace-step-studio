// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { isLoopback, resolveLanPin, lanPinGate } from './lan-pin.js';

describe('isLoopback', () => {
  it('knows this machine', () => {
    for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(isLoopback(a), a).toBe(true);
    for (const a of ['192.168.1.20', '::ffff:192.168.1.20', '', undefined]) expect(isLoopback(a), String(a)).toBe(false);
  });
});

describe('resolveLanPin', () => {
  it("uses the user's STUDIO_PIN when it has 6 characters or more", () => {
    expect(resolveLanPin({ STUDIO_PIN: ' 482193 ' })).toEqual({ pin: '482193', generated: false, tooShort: false });
  });
  it('otherwise makes a 6-digit code for this run, and says when a STUDIO_PIN was too short', () => {
    for (const [env, tooShort] of [[{}, false], [{ STUDIO_PIN: '4821' }, true]] as const) {
      const r = resolveLanPin(env);
      expect(r.generated).toBe(true);
      expect(r.tooShort).toBe(tooShort);
      expect(r.pin).toMatch(/^\d{6}$/);
    }
  });
});

let server: http.Server | null = null;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = null;
});

// The test's requests all come from 127.0.0.1: the address the gate sees is taken from a test header instead.
async function start(enabled: boolean, now = () => Date.now()) {
  const app = express();
  app.use(lanPinGate({ enabled, pin: '482193', secret: 'k'.repeat(64), remoteAddress: (req) => String(req.headers['x-test-ip'] || '127.0.0.1'), now }));
  app.get('/api/auth/auto', (_req, res) => { res.json({ token: 't' }); });
  app.get('/audio/a.mp3', (_req, res) => { res.send('audio'); });
  server = http.createServer(app);
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

const PHONE = { 'x-test-ip': '192.168.1.20' };
const post = (base: string, pin: string, headers: Record<string, string> = PHONE) =>
  fetch(`${base}/lan-pin`, { method: 'POST', redirect: 'manual', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `pin=${encodeURIComponent(pin)}` });

describe('lanPinGate', () => {
  it('lets everything through when LAN mode is off (the Studio then answers this machine only anyway)', async () => {
    const base = await start(false);
    expect((await fetch(`${base}/api/auth/auto`, { headers: PHONE })).status).toBe(200);
  });

  it('never asks this machine for the code when it opens the Studio by a local name', async () => {
    const base = await start(true);
    expect((await fetch(`${base}/api/auth/auto`)).status).toBe(200);
  });

  it('asks this machine for the code under any other name: a web page that rebound its domain to 127.0.0.1', async () => {
    const base = await start(true);
    const port = new URL(base).port;
    for (const host of [`evil.example:${port}`, `192.168.1.10:${port}`]) {
      const res = await new Promise<number>((resolve, reject) => {
        http.get(`${base}/api/auth/auto`, { headers: { Host: host } }, (r) => { r.resume(); resolve(r.statusCode ?? 0); }).on('error', reject);
      });
      expect(res, host).toBe(401);
    }
  });

  it('asks another device for the code before anything: the API, the audio files, the page', async () => {
    const base = await start(true);
    const api = await fetch(`${base}/api/auth/auto`, { headers: PHONE });
    expect(api.status).toBe(401);
    expect((await fetch(`${base}/audio/a.mp3`, { headers: PHONE })).status).toBe(401);
    const page = await fetch(`${base}/`, { headers: { ...PHONE, Accept: 'text/html' } });
    expect(page.status).toBe(401);
    const html = await page.text();
    expect(html).toContain('<form method="post" action="/lan-pin"');
    expect(html).not.toContain('<script');
  });

  it('opens the Studio to that device once the right code is given, with a cookie kept 30 days', async () => {
    const base = await start(true);
    const ok = await post(base, '482193');
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toBe('/');
    const cookie = ok.headers.get('set-cookie') || '';
    expect(cookie).toMatch(/^studio_lan=[0-9a-f]{64};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Max-Age=2592000');
    const pair = cookie.split(';')[0];
    expect((await fetch(`${base}/api/auth/auto`, { headers: { ...PHONE, Cookie: `other=1; ${pair}` } })).status).toBe(200);
    expect((await fetch(`${base}/audio/a.mp3`, { headers: { ...PHONE, Cookie: pair } })).status).toBe(200);
  });

  it('refuses a wrong code or a forged cookie', async () => {
    const base = await start(true);
    const bad = await post(base, '000000');
    expect(bad.status).toBe(401);
    expect(bad.headers.get('set-cookie')).toBeNull();
    expect((await fetch(`${base}/api/auth/auto`, { headers: { ...PHONE, Cookie: 'studio_lan=' + 'a'.repeat(64) } })).status).toBe(401);
  });

  it('stops a device after 5 wrong codes for 10 minutes, even with the right one', async () => {
    let t = 1_000_000;
    const base = await start(true, () => t);
    for (let i = 0; i < 5; i++) expect((await post(base, '000000')).status).toBe(401);
    expect((await post(base, '482193')).status).toBe(429);
    expect((await post(base, '482193', { 'x-test-ip': '192.168.1.30' })).status).toBe(303);
    t += 10 * 60 * 1000 + 1;
    expect((await post(base, '482193')).status).toBe(303);
  });
});
