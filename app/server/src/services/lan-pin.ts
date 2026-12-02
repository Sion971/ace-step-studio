// services/lan-pin.ts
//
// A code for the other devices of the network, in LAN mode only (STUDIO_LAN=1).
// The Studio's accounts have no password: /api/auth/auto gives the first account to whoever asks, /api/auth/setup logs in to
// an account by its name, and the audio files are served to anyone. That is fine on this machine, not on a shared network.
// So, in LAN mode, a request from another device gets nothing (page, API, audio) until that device has given the code once:
// it then keeps a cookie for 30 days. This machine is not asked for it when it opens the Studio by a local name (localhost,
// 127.0.0.1): a request from this machine under another name is a web page that rebound its own domain to 127.0.0.1 (DNS
// rebinding, what local-only.ts refuses outside LAN mode), so it must give the code like any other device. Without LAN mode the
// gate does nothing (the Studio only answers this machine then, see local-only.ts).
//
// The code is STUDIO_PIN (6 characters or more: 4 digits fall to someone who keeps changing address on the network), else 6
// random digits made at each start and shown in the terminal.
// The cookie is an HMAC of the code with the session key: changing the code signs every device out.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { isLocalHost } from './local-only.js';
import express, { type Request, type Response, type NextFunction, type RequestHandler } from 'express';

const COOKIE = 'studio_lan';
const COOKIE_MAX_AGE_S = 30 * 24 * 3600;
const MAX_FAILURES = 5;
const LOCK_MS = 10 * 60 * 1000;

export function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

export const MIN_PIN_LENGTH = 6;

/** `tooShort`: a STUDIO_PIN was set but has fewer than 6 characters, so it is not used (say so in the terminal). */
export function resolveLanPin(env: NodeJS.ProcessEnv = process.env): { pin: string; generated: boolean; tooShort: boolean } {
  const own = (env.STUDIO_PIN || '').trim();
  if (own.length >= MIN_PIN_LENGTH) return { pin: own, generated: false, tooShort: false };
  return { pin: String(randomInt(0, 1_000_000)).padStart(6, '0'), generated: true, tooShort: own.length > 0 };
}

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function page(message: string): string {
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ACE-Step Studio</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#000;color:#e4e4e7;font-family:system-ui,sans-serif}
form{background:#18181b;border-radius:20px;padding:28px;width:min(320px,86vw);display:flex;flex-direction:column;gap:14px}
h1{font-size:18px;margin:0}p{font-size:14px;color:#a1a1aa;margin:0}
input{font-size:22px;letter-spacing:.3em;text-align:center;padding:10px;border-radius:12px;border:1px solid #3f3f46;background:#09090b;color:#fff}
button{font-size:15px;padding:11px;border:0;border-radius:12px;background:#ec4899;color:#fff;font-weight:600}
.e{color:#f87171}
</style></head><body>
<form method="post" action="/lan-pin">
<h1>ACE-Step Studio</h1>
<p>Saisis le code affiché dans le terminal du Studio. / Enter the code shown in the Studio's terminal.</p>
${message ? `<p class="e">${message}</p>` : ''}
<input name="pin" inputmode="numeric" autocomplete="one-time-code" autofocus required>
<button type="submit">OK</button>
</form></body></html>`;
}

export interface LanPinOptions {
  enabled: boolean;
  pin: string;
  secret: string;
  /** Who is asking (the socket's address); replaceable for tests. */
  remoteAddress?: (req: Request) => string | undefined;
  now?: () => number;
}

export function lanPinGate(opts: LanPinOptions): RequestHandler {
  if (!opts.enabled) return (_req, _res, next) => next();
  const remote = opts.remoteAddress ?? ((req: Request) => req.socket.remoteAddress);
  const now = opts.now ?? Date.now;
  const token = createHmac('sha256', opts.secret).update(`lan-pin:${opts.pin}`).digest('hex');
  const failures = new Map<string, { count: number; until: number }>();
  const parseForm = express.urlencoded({ extended: false, limit: '1kb' });

  const answer = (req: Request, res: Response, status: number, message = '') => {
    if ((req.headers.accept || '').includes('text/html') || req.path === '/lan-pin') {
      res.status(status).type('html').send(page(message));
    } else {
      res.status(status).json({ error: 'This device must enter the Studio code first (LAN mode).' });
    }
  };

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = remote(req) || '';
    if (isLoopback(ip) && isLocalHost(req.headers.host)) { next(); return; }

    if (req.path === '/lan-pin' && req.method === 'POST') {
      const state = failures.get(ip);
      if (state && state.until > now()) {
        answer(req, res, 429, 'Trop d’essais : réessaie dans 10 minutes. / Too many tries: wait 10 minutes.');
        return;
      }
      parseForm(req, res, () => {
        const given = String((req.body as { pin?: unknown } | undefined)?.pin ?? '').trim();
        if (given && sameText(given, opts.pin)) {
          failures.delete(ip);
          res.setHeader('Set-Cookie', `${COOKIE}=${token}; Max-Age=${COOKIE_MAX_AGE_S}; Path=/; HttpOnly; SameSite=Lax`);
          res.redirect(303, '/');
          return;
        }
        const lockOver = state !== undefined && state.until !== 0 && state.until <= now();
        const count = (lockOver ? 0 : state?.count ?? 0) + 1;
        failures.set(ip, { count, until: count >= MAX_FAILURES ? now() + LOCK_MS : 0 });
        console.warn(`[LAN] wrong code from ${ip} (${count}/${MAX_FAILURES})`);
        answer(req, res, 401, 'Code incorrect. / Wrong code.');
      });
      return;
    }

    const cookie = readCookie(req.headers.cookie, COOKIE);
    if (cookie && sameText(cookie, token)) { next(); return; }
    answer(req, res, 401);
  };
}
