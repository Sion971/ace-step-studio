// services/local-only.ts
//
// The Studio is a single-user application: it hands a token to whoever asks (/api/auth/auto), and it reads and writes files on this
// machine. So, by default, it only answers this machine:
//   - it listens on 127.0.0.1, not on every interface: another device of the network cannot reach it;
//   - it refuses a request whose Host is not a name of this machine. Without that, a web page could rebind its own domain to 127.0.0.1
//     (DNS rebinding) and call the Studio from the user's browser as if it were the Studio's own page.
// STUDIO_LAN=1 opens it to the local network, for someone who chooses to use it from another device.

import type { Request, Response, NextFunction, RequestHandler } from 'express';

export function isLanMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.STUDIO_LAN || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

export function listenHost(lan: boolean): string {
  return lan ? '0.0.0.0' : '127.0.0.1';
}

const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '::1']);

export function isLocalHost(host: string | undefined): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase();
  // "[::1]:3001" -> "::1", "localhost:3001" -> "localhost"
  const name = h.startsWith('[') ? h.slice(1, h.indexOf(']')) : h.replace(/:\d+$/, '');
  return LOCAL_NAMES.has(name);
}

export function localHostGuard(lan: boolean): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (lan || isLocalHost(req.headers.host)) {
      next();
      return;
    }
    res.status(403).json({ error: 'The Studio only answers this machine (open it on http://localhost). Set STUDIO_LAN=1 to open it to the local network.' });
  };
}
