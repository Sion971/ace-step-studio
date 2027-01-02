// @vitest-environment node
// A workspace is deleted only when it is empty; a playlist, whatever it holds.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'workspaces-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
vi.mock('../middleware/auth.js', () => {
  const user = (req: any, _res: any, next: any) => { req.user = { id: 'u1' }; next(); };
  return { authMiddleware: user, optionalAuthMiddleware: user };
});

let db: any;
let server: http.Server;
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ db } = await import('../db/pool.js'));
  await import('../db/migrate.js');
  db.exec(`INSERT INTO users (id, username) VALUES ('u1', 'sion');
    INSERT INTO songs (id, user_id, title, audio_url) VALUES ('s1', 'u1', 'one', '/audio/1.mp3');
    INSERT INTO reference_tracks (id, user_id, filename, storage_key) VALUES ('t1', 'u1', 'a.mp3', 'a.mp3');
    INSERT INTO playlists (id, user_id, name, kind) VALUES ('song', 'u1', 'a', 'workspace'), ('import', 'u1', 'b', 'workspace'), ('empty', 'u1', 'c', 'workspace'), ('list', 'u1', 'd', 'playlist');
    INSERT INTO playlist_songs (playlist_id, song_id, position) VALUES ('song', 's1', 0), ('list', 's1', 0);
    INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES ('import', 't1', 0);`);
  const app = express();
  app.use('/', (await import('./playlists.js')).default);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
});
afterAll(() => { server.close(); db.close(); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const remove = async (id: string) => {
  const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${id}`, { method: 'DELETE' });
  return [r.status, (await r.json() as { code?: string }).code];
};

it('a workspace that holds a song or an import is kept', async () => {
  expect([await remove('song'), await remove('import')]).toEqual([[409, 'workspace_not_empty'], [409, 'workspace_not_empty']]);
  expect([await remove('empty'), await remove('list')]).toEqual([[200, undefined], [200, undefined]]);
  expect(db.prepare('SELECT id FROM playlists ORDER BY id').all().map((p: { id: string }) => p.id)).toEqual(['import', 'song']);
  db.prepare("UPDATE songs SET deleted_at = '2027-01-01' WHERE id = 's1'").run(); // in the bin: the workspace is shown empty
  expect(await remove('song')).toEqual([200, undefined]);
});
