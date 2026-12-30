// @vitest-environment node
// The bin of songs, with the real routes, database and files: a deleted song is seen nowhere, comes back whole, and its files go when
// it leaves the bin.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'trash-'));
const audioDir = path.join(dir, 'audio');
process.env.DATABASE_PATH = path.join(dir, 'test.db');
process.env.AUDIO_DIR = audioDir;
process.env.STUDIO_PROJECTS_DIR = path.join(dir, 'projects');
process.env.ACESTEP_PATH = path.join(dir, 'engine');
vi.mock('../services/engine-service.js', () => ({ engineLora: {}, reloadEngine: vi.fn(), readEngineSettings: vi.fn() }));
vi.mock('../middleware/auth.js', () => {
  const user = (req: any, _res: any, next: any) => { req.user = { id: String(req.headers['x-user'] ?? 'u1'), username: 'sion' }; next(); };
  return { authMiddleware: user, optionalAuthMiddleware: user };
});

const locked = vi.hoisted(() => ({ name: '' }));
vi.mock('fs', async (orig) => {
  const fs = await orig<typeof import('fs')>();
  const held = (full: unknown) => { if (locked.name && String(full).includes(locked.name)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  return { ...fs, renameSync: (from: string, to: string) => { held(from); fs.renameSync(from, to); }, rmSync: (full: string, o?: object) => { held(full); fs.rmSync(full, o); } };
});

let db: any;
let trash: typeof import('../services/song-trash.js');
let server: http.Server;
let base = '';
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ db } = await import('../db/pool.js'));
  await import('../db/migrate.js');
  trash = await import('../services/song-trash.js');
  const app = express();
  app.use(express.json());
  for (const name of ['songs', 'playlists', 'users', 'trash', 'lora']) app.use(`/api/${name}`, (await import(`./${name}.ts`)).default);
  app.use('/api/studio-projects', (await import('./studio-projects.js')).default);
  app.use('/api/reference-tracks', (await import('./referenceTrack.js')).default);
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(() => { server.close(); db.close(); rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

const file = (name: string) => path.join(audioDir, 'u1', name);
const add = (id: string, audio = `${id}.flac`, user = 'u1') => {
  writeFileSync(file(audio), 'sound');
  writeFileSync(file(`${id}.jpg`), 'cover');
  db.prepare('INSERT INTO songs (id, user_id, title, audio_url, cover_url, is_public) VALUES (?, ?, ?, ?, ?, 1)').run(id, user, `Song ${id}`, `/audio/u1/${audio}`, `/audio/u1/${id}.jpg`);
};
beforeEach(() => {
  mkdirSync(path.join(audioDir, 'u1'), { recursive: true });
  db.exec('DELETE FROM users');
  for (const id of ['u1', 'u2']) db.prepare('INSERT INTO users (id, username) VALUES (?, ?)').run(id, id);
  add('a'); add('b');
  db.exec("INSERT INTO playlists (id, user_id, name, is_public, kind) VALUES ('p', 'u1', 'Mine', 1, 'playlist'), ('w', 'u1', 'Work', 0, 'workspace')");
  db.exec("INSERT INTO playlist_songs (playlist_id, song_id, position) VALUES ('p', 'a', 1), ('p', 'b', 2), ('w', 'a', 1)");
  db.exec("INSERT INTO liked_songs (user_id, song_id) VALUES ('u1', 'a')");
});
const call = async (method: string, route: string, body?: object, user = 'u1') => {
  const r = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', 'x-user': user }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const ids = (rows: any[]) => rows.map((s) => s.id).sort();
/** Everywhere a song is listed or counted. */
const seen = async () => ({
  mine: ids((await call('GET', '/songs')).body.songs),
  liked: ids((await call('GET', '/songs/liked/list')).body.songs),
  shared: ids((await call('GET', '/songs/public')).body.songs),
  featured: ids((await call('GET', '/songs/public/featured')).body.songs),
  profile: ids((await call('GET', '/users/u1/songs')).body.songs),
  playlist: ids((await call('GET', '/playlists/p')).body.songs),
  counts: (await call('GET', '/playlists')).body.playlists.map((p: any) => `${p.id}${p.song_count}`).sort(),
  profileCount: (await call('GET', '/users/u1/playlists')).body.playlists[0].song_count,
  filed: (await call('GET', '/playlists/workspace-song-ids')).body.songIds,
});

it('a deleted song is seen nowhere, keeps its files, and comes back with its playlists and its heart', async () => {
  const before = await seen();
  expect((await call('DELETE', '/songs/a')).status).toBe(200);
  expect(await seen()).toEqual({ mine: ['b'], liked: [], shared: ['b'], featured: ['b'], profile: ['b'], playlist: ['b'], counts: ['p1', 'w0'], profileCount: 1, filed: [] });
  for (const [method, route] of [['GET', '/songs/a'], ['GET', '/songs/a/full'], ['PATCH', '/songs/a'], ['DELETE', '/songs/a']]) {
    expect((await call(method, route, method === 'PATCH' ? { title: 'x' } : undefined)).status, `${method} ${route}`).toBe(404);
  }
  expect(existsSync(file('a.flac'))).toBe(true);

  const { songs, bytes, days } = (await call('GET', '/trash')).body;
  expect(songs).toMatchObject([{ id: 'a', title: 'Song a', days_left: 30, bytes: 10 }]);
  expect([bytes, days]).toEqual([10, 30]);

  expect((await call('POST', '/trash/restore', { ids: ['a'] })).body).toEqual({ restored: 1, failed: 0 });
  expect(await seen()).toEqual(before);
  expect((await call('GET', '/trash')).body.songs).toEqual([]);
});

it('emptying the bin takes the songs and their files, and nothing else', async () => {
  await call('DELETE', '/songs/a');
  expect((await call('POST', '/trash/empty')).body).toEqual({ removed: 1, failed: 0 });
  expect(['a.flac', 'a.jpg', 'b.flac', 'b.jpg'].map((f) => existsSync(file(f)))).toEqual([false, false, true, true]);
  expect((await call('GET', '/songs')).body.songs).toHaveLength(1);
});

it('one song leaves the bin for good while the other stays; a song of the library cannot be removed that way', async () => {
  await call('DELETE', '/songs/a');
  add('c'); await call('DELETE', '/songs/c');
  expect((await call('POST', '/trash/empty', { ids: ['c', 'b'] })).body.removed).toBe(1);
  expect(ids((await call('GET', '/trash')).body.songs)).toEqual(['a']);
  expect(existsSync(file('b.flac'))).toBe(true);
});

it('a file that another song still uses stays', async () => {
  add('c', 'a.flac');
  await call('DELETE', '/songs/a');
  await call('POST', '/trash/empty');
  expect(existsSync(file('a.flac'))).toBe(true);
});

it('the bin of somebody else is not seen, restored nor emptied', async () => {
  await call('DELETE', '/songs/a');
  expect((await call('GET', '/trash', undefined, 'u2')).body.songs).toEqual([]);
  expect((await call('POST', '/trash/restore', { ids: ['a'] }, 'u2')).body.restored).toBe(0);
  expect((await call('POST', '/trash/empty', undefined, 'u2')).body.removed).toBe(0);
});

it('after 30 days, and not before, a song leaves by itself', async () => {
  await call('DELETE', '/songs/a'); await call('DELETE', '/songs/b');
  db.exec("UPDATE songs SET deleted_at = datetime('now', '-31 days') WHERE id = 'a'; UPDATE songs SET deleted_at = datetime('now', '-29 days') WHERE id = 'b'");
  expect(await trash.removeOldTrash()).toBe(1);
  expect((await call('GET', '/trash')).body.songs).toMatchObject([{ id: 'b', days_left: 1 }]);
});

it('a request without a list of songs restores nothing', async () => {
  expect((await call('POST', '/trash/restore', {})).status).toBe(400);
  expect((await call('POST', '/trash/empty', { ids: 'a' })).status).toBe(400);
});

// ---------------------------------------------------------------------------------------------------------- imported audio
const addImport = (id: string, user = 'u1') => {
  writeFileSync(file(`${id}.mp3`), 'import');
  writeFileSync(file(`${id}.png`), 'cover');
  db.prepare("INSERT INTO reference_tracks (id, user_id, filename, storage_key, cover_key) VALUES (?, ?, ?, ?, ?)").run(id, user, `Demo ${id}.mp3`, `u1/${id}.mp3`, `u1/${id}.png`);
};
const seenImports = async () => ({
  mine: ids((await call('GET', '/reference-tracks')).body.tracks),
  playlist: ids((await call('GET', '/playlists/p')).body.songs),
  counts: (await call('GET', '/playlists')).body.playlists.map((p: any) => `${p.id}${p.song_count}`).sort(),
  filed: (await call('GET', '/playlists/workspace-song-ids')).body.songIds.sort(),
});

it('imported audio goes to the bin as well, and comes back with its playlist and its workspace', async () => {
  addImport('t');
  db.exec("INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES ('p', 't', 3), ('w', 't', 2)");
  const before = await seenImports();
  expect(before).toEqual({ mine: ['t'], playlist: ['a', 'b', 'upload_t'], counts: ['p3', 'w2'], filed: ['a', 'upload_t'] });
  expect((await call('DELETE', '/reference-tracks/t', undefined, 'u2')).status).toBe(403);
  expect((await call('DELETE', '/reference-tracks/t')).status).toBe(200);
  expect(await seenImports()).toEqual({ mine: [], playlist: ['a', 'b'], counts: ['p2', 'w1'], filed: ['a'] });
  for (const [method, route] of [['PATCH', ''], ['DELETE', '']]) expect((await call(method, `/reference-tracks/t${route}`, method === 'PATCH' ? { duration: 3 } : undefined)).status).toBe(404);
  expect(existsSync(file('t.mp3'))).toBe(true);
  await call('DELETE', '/songs/a');
  expect((await call('GET', '/trash')).body.songs).toHaveLength(2);
  expect((await call('GET', '/trash')).body.songs.find((s: any) => s.id === 'upload_t'))
    .toMatchObject({ title: 'Demo t', cover_url: expect.stringContaining('t.png'), days_left: 30, bytes: 11 });
  expect((await call('POST', '/trash/restore', { ids: ['a', 'upload_t'] })).body).toEqual({ restored: 2, failed: 0 });
  expect(await seenImports()).toEqual(before);
});

it('an import leaves the bin with its files, by hand or after 30 days, and nothing else goes with it', async () => {
  addImport('t'); addImport('v'); addImport('x');
  for (const id of ['t', 'v']) await call('DELETE', `/reference-tracks/${id}`);
  expect((await call('POST', '/trash/empty', { ids: ['upload_t'] })).body).toEqual({ removed: 1, failed: 0 });
  expect(['t.mp3', 't.png', 'v.mp3'].map((f) => existsSync(file(f)))).toEqual([false, false, true]);
  db.exec("UPDATE reference_tracks SET deleted_at = datetime('now', '-31 days') WHERE id = 'v'");
  expect(await trash.removeOldTrash()).toBe(1);
  expect(['v.mp3', 'x.mp3', 'a.flac'].map((f) => existsSync(file(f)))).toEqual([false, true, true]);
  expect(ids((await call('GET', '/reference-tracks')).body.tracks)).toEqual(['x']);
});

it('a file that a song still uses stays when the import goes', async () => {
  addImport('t');
  add('c', 't.mp3');
  await call('DELETE', '/reference-tracks/t');
  await call('POST', '/trash/empty');
  expect(existsSync(file('t.mp3'))).toBe(true);
});

// ------------------------------------------------------------------------------------------------------ projects of the editor
const addProject = async (name: string, user = 'u1'): Promise<string> => {
  const form = new FormData();
  form.append('name', name);
  form.append('project', new Blob(['12345']), 'p.amss');
  return ((await (await fetch(`${base}/studio-projects`, { method: 'POST', headers: { 'x-user': user }, body: form })).json()) as any).project.id;
};
const projects = async () => (await call('GET', '/studio-projects')).body.projects;
const projectFiles = (id: string) => ['amss', 'json'].map((e) => existsSync(path.join(dir, 'projects', 'u1', `${id}.${e}`)));

it('a project of the editor goes to the bin, comes back as it was, and leaves with its files', async () => {
  const id = await addProject('My mix');
  const before = await projects();
  expect((await call('DELETE', `/studio-projects/${id}`)).status).toBe(200);
  expect(await projects()).toEqual([]);
  expect((await call('GET', '/trash')).body.songs).toMatchObject([{ id: `project_${id}`, title: 'My mix', days_left: 30, bytes: 5, audio_url: null }]);
  expect((await call('GET', '/trash', undefined, 'u2')).body.songs).toEqual([]);
  expect((await call('POST', '/trash/restore', { ids: [`project_${id}`] }, 'u2')).body).toEqual({ restored: 0, failed: 0 });
  expect((await call('POST', '/trash/restore', { ids: [`project_${id}`, 'project_../../x'] })).body).toEqual({ restored: 1, failed: 0 });
  expect(await projects()).toEqual(before);
  expect((await call('POST', '/trash/empty', { ids: [`project_${id}`] })).body.removed).toBe(0); // not in the bin
  await call('DELETE', `/studio-projects/${id}`);
  expect((await call('POST', '/trash/empty')).body).toEqual({ removed: 1, failed: 0 });
  expect(projectFiles(id)).toEqual([false, false]);
});

it('a project too leaves by itself after 30 days, and not before', async () => {
  const [old, recent, kept] = [await addProject('old'), await addProject('recent'), await addProject('kept')];
  const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  for (const [id, n] of [[old, 31], [recent, 29]] as const) {
    await call('DELETE', `/studio-projects/${id}`);
    writeFileSync(path.join(dir, 'projects', 'u1', `${id}.json`), JSON.stringify({ name: id, updatedAt: days(40), deletedAt: days(n) }));
  }
  expect(await trash.removeOldTrash()).toBe(1);
  expect([old, recent, kept].map(projectFiles)).toEqual([[false, false], [true, true], [true, true]]);
  await call('POST', '/trash/empty');
});

// ---------------------------------------------------------------------------------------------------------------------- LoRAs
const loraDir = path.join(dir, 'engine', 'lora_output');
const addLora = (name: string, hub?: object, weights = 'weights') => {
  mkdirSync(path.join(loraDir, name), { recursive: true });
  writeFileSync(path.join(loraDir, name, 'adapter_config.json'), '{}');
  writeFileSync(path.join(loraDir, name, 'adapter_model.safetensors'), weights);
  if (hub) writeFileSync(path.join(loraDir, name, 'lora_hub.json'), JSON.stringify(hub));
};
const loras = async () => (await call('GET', '/lora/available')).body.loras.map((l: any) => l.name);
const weightsOf = (name: string) => readFileSync(path.join(loraDir, name, 'adapter_model.safetensors'), 'utf8');
const binOf = () => (existsSync(path.join(loraDir, '.trash')) ? readdirSync(path.join(loraDir, '.trash')) : []);

it('a LoRA trained here goes to the bin of who deleted it, and comes back whole', async () => {
  rmSync(loraDir, { recursive: true, force: true });
  addLora('Rap français', { source: 'studio-training', repo: null }); addLora('other');
  expect((await call('DELETE', `/lora/available/${encodeURIComponent('Rap français')}`)).body).toEqual({ trashed: true });
  expect(await loras()).toEqual(['other']);
  const { songs } = (await call('GET', '/trash')).body;
  expect(songs).toMatchObject([{ id: expect.stringMatching(/^lora_/), title: 'Rap français', days_left: 30, audio_url: null }]);
  expect(songs[0].bytes).toBeGreaterThan(8);
  expect((await call('GET', '/trash', undefined, 'u2')).body.songs).toEqual([]);
  expect((await call('POST', '/trash/restore', { ids: [songs[0].id] }, 'u2')).body.restored).toBe(0);
  expect((await call('POST', '/trash/restore', { ids: [songs[0].id, 'lora_../../x'] })).body).toEqual({ restored: 1, failed: 0 });
  expect(await loras()).toEqual(['other', 'Rap français']);
  expect(binOf()).toEqual([]);
});

it('one that comes back while its name is taken gets another, and replaces nothing', async () => {
  rmSync(loraDir, { recursive: true, force: true });
  addLora('final', undefined, 'first');
  await call('DELETE', '/lora/available/final');
  addLora('final', undefined, 'second');
  const [{ id }] = (await call('GET', '/trash')).body.songs;
  await call('POST', '/trash/restore', { ids: [id] });
  expect([weightsOf('final'), weightsOf('final-2')]).toEqual(['second', 'first']);
});

it('one of the catalog is deleted at once: it downloads again', async () => {
  rmSync(loraDir, { recursive: true, force: true });
  addLora('house', { source: 'huggingface', repo: 'someone/house' });
  expect((await call('DELETE', '/lora/available/house')).body).toEqual({ trashed: false });
  expect(await loras()).toEqual([]);
  expect(binOf()).toEqual([]);
  expect((await call('GET', '/trash')).body.songs).toEqual([]);
});

it('a LoRA leaves the bin for good by hand or after 30 days, with what a cut left behind', async () => {
  rmSync(loraDir, { recursive: true, force: true });
  for (const n of ['a', 'b', 'c']) { addLora(n); await call('DELETE', `/lora/available/${n}`); }
  const binned = (await call('GET', '/trash')).body.songs as { id: string; title: string }[];
  const idOf = (title: string) => binned.find((s) => s.title === title)!.id;
  expect((await call('POST', '/trash/empty', { ids: [idOf('a')] })).body).toEqual({ removed: 1, failed: 0 });
  const note = path.join(loraDir, '.trash', `${idOf('b').slice('lora_'.length)}.json`);
  writeFileSync(note, JSON.stringify({ ...JSON.parse(readFileSync(note, 'utf8')), deletedAt: new Date(Date.now() - 31 * 86_400_000).toISOString() }));
  mkdirSync(path.join(loraDir, '.trash', 'half-deleted'));
  expect(await trash.removeOldTrash()).toBe(1);
  expect((await call('GET', '/trash')).body.songs.map((s: any) => s.title)).toEqual(['c']);
  expect(binOf()).toHaveLength(2);
  await call('POST', '/trash/empty');
});

it('a LoRA in use, or one that is not in the list, is not deleted', async () => {
  rmSync(loraDir, { recursive: true, force: true });
  addLora('rap'); addLora('checkpoints');
  const { setLoraState } = await import('../services/lora-state.js');
  const { work } = await import('../services/work.js');
  const refused = async (name: string) => { const r = await call('DELETE', `/lora/available/${name}`); return [r.status, r.body.code]; };
  for (const held of ['./lora_output/rap', path.join(loraDir, 'rap')]) {
    setLoraState({ loaded: true, active: false, scale: 1, path: held });
    expect(await refused('rap')).toEqual([409, 'lora_loaded']);
  }
  setLoraState();
  const tool = work.begin('tool');
  expect(await refused('rap')).toEqual([409, 'lora_busy']);
  tool.end();
  for (const name of ['checkpoints', '..%2F..', '.trash', 'none']) expect((await refused(name))[0], name).toBe(404);
  expect(weightsOf('rap')).toBe('weights');
});

it('what cannot come back does not hold the rest, and is said', async () => {
  rmSync(loraDir, { recursive: true, force: true });
  addLora('held'); await call('DELETE', '/lora/available/held'); await call('DELETE', '/songs/a');
  const project = await addProject('mix'); await call('DELETE', `/studio-projects/${project}`);
  const binned = (await call('GET', '/trash')).body.songs as { id: string }[];
  locked.name = binned.find((s) => s.id.startsWith('lora_'))!.id.slice('lora_'.length);
  try {
    expect((await call('POST', '/trash/restore', { ids: binned.map((s) => s.id) })).body).toEqual({ restored: 2, failed: 1 });
  } finally { locked.name = ''; }
  expect((await call('GET', '/trash')).body.songs.map((s: any) => s.title)).toEqual(['held']);
  await call('POST', '/trash/empty');
});

it('a LoRA whose account is gone (a library from another computer) is shown to everybody, never lost unseen', async () => {
  rmSync(loraDir, { recursive: true, force: true });
  addLora('mine'); await call('DELETE', '/lora/available/mine');
  const [{ id }] = (await call('GET', '/trash')).body.songs;
  const note = path.join(loraDir, '.trash', `${id.slice('lora_'.length)}.json`);
  writeFileSync(note, JSON.stringify({ ...JSON.parse(readFileSync(note, 'utf8')), userId: 'of-the-other-computer' }));
  expect((await call('GET', '/trash')).body.songs).toMatchObject([{ id, title: 'mine' }]);
  expect((await call('POST', '/trash/restore', { ids: [id] })).body).toEqual({ restored: 1, failed: 0 });
});

it('one of the catalog with a file in use has left the menu all the same: no error', async () => {
  rmSync(loraDir, { recursive: true, force: true });
  addLora('house', { source: 'huggingface', repo: 'someone/house' });
  locked.name = `.trash${path.sep}`;
  try {
    expect(await call('DELETE', '/lora/available/house')).toEqual({ status: 200, body: { trashed: false } });
  } finally { locked.name = ''; }
  await trash.removeOldTrash();
  expect(binOf()).toEqual([]);
});
