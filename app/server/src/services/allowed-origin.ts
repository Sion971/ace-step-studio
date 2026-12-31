// services/allowed-origin.ts
//
// Which pages may read the answers of the Studio, the sign-in token among them: its own, and in development those of this machine
// (Vite is on another port), or of the local network in LAN mode. The address is read as a browser reads it, never searched for
// "localhost": http://localhost.evil.com is a site like any other.
import { isIPv4 } from 'node:net';
import type { RequestHandler } from 'express';
import { isLocalHost } from './local-only.js';

export interface OriginRules { lan: boolean; development: boolean; frontendUrl: string }

const LOCAL_NETWORK = /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./;

export function isAllowedOrigin(origin: string, { lan, development, frontendUrl }: OriginRules): boolean {
  if (origin === frontendUrl) return true;
  if (!development || !URL.canParse(origin)) return false;
  const { protocol, host, hostname } = new URL(origin);
  if (protocol !== 'http:' && protocol !== 'https:') return false;
  return isLocalHost(host) || (lan && isIPv4(hostname) && LOCAL_NETWORK.test(hostname));
}

/** Refuses the others. A request without an origin (curl, an address typed in the browser) is not a page's. */
export function originGuard(rules: OriginRules): RequestHandler {
  return (req, res, next) => {
    const { origin } = req.headers;
    if (!origin || isAllowedOrigin(origin, rules)) { next(); return; }
    res.status(403).json({ error: 'This page may not use the Studio.' });
  };
}
