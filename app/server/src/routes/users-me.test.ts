// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const query = vi.hoisted(() => vi.fn(async (sql: string) => ({ rows: sql.startsWith('UPDATE') ? [{ id: 'u1' }] : [] })));
vi.mock('../db/pool.js', () => ({ pool: { query } }));
vi.mock('../services/storage/factory.js', () => ({ getStorageProvider: () => ({}) }));
vi.mock('../middleware/auth.js', () => {
  const pass = (req: { user?: unknown }, _res: unknown, next: () => void) => { req.user = { id: 'u1' }; next(); };
  return { authMiddleware: pass, optionalAuthMiddleware: pass };
});
const { default: router } = await import('./users.js');

let server: Server;
beforeAll(async () => {
  server = express().use(express.json(), router).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
});
afterAll(() => { server.close(); });
const patch = async (body: object) => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/me`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})).status;

it('refuses a profile that is no text, without touching the database', async () => {
  for (const body of [{ username: 5 }, { username: null }, { username: ' ' }, { username: {} }, { bio: {} }, { avatarUrl: [1] }, { bannerUrl: 3 }]) {
    expect(await patch(body), JSON.stringify(body)).toBe(400);
  }
  expect(query).not.toHaveBeenCalled();
});

it('takes texts, and null to remove one', async () => {
  expect(await patch({ username: 'Ana', bio: null, avatarUrl: '/a.png' })).toBe(200);
});
