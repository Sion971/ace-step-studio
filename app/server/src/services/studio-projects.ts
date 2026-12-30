// services/studio-projects.ts
//
// The projects of the editor on the disk: <data>/studio-projects/<userId>/<id>.amss, and <id>.json for its name and dates. One in the bin
// (song-trash.ts) has a `deletedAt` in its .json; both files stay in their place until it leaves for good.
import { existsSync } from 'fs';
import { readdir, readFile, rename, rm, stat, writeFile } from 'fs/promises';
import path from 'path';
import { PROJECTS_DIR } from './library-paths.js';

export const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface ProjectMeta { id: string; name: string; size: number; updatedAt: string }
export interface StoredProject extends ProjectMeta { deletedAt: string | null }

/** The folder of a user. The id comes from the token, but it is checked anyway: it becomes part of a path. */
export function userDir(userId: string): string {
  if (!/^[\w-]+$/.test(userId)) throw new Error('invalid user id');
  return path.join(PROJECTS_DIR, userId);
}

const fileOf = (userId: string, id: string, extension: 'amss' | 'json') => path.join(userDir(userId), `${id}.${extension}`);

/** In the bin or not; null when there is none. */
export async function readProject(userId: string, id: string): Promise<StoredProject | null> {
  if (!PROJECT_ID.test(id)) return null;
  const file = await stat(fileOf(userId, id, 'amss')).catch(() => null);
  if (!file) return null;
  let meta: { name?: unknown; updatedAt?: unknown; deletedAt?: unknown } = {};
  try { meta = JSON.parse(await readFile(fileOf(userId, id, 'json'), 'utf-8')) ?? {}; } catch { /* lost: the project is still there */ }
  return {
    id, name: String(meta.name || 'Projet'), size: file.size, updatedAt: String(meta.updatedAt || file.mtime.toISOString()),
    deletedAt: typeof meta.deletedAt === 'string' ? meta.deletedAt : null,
  };
}

export async function projectsOf(userId: string): Promise<StoredProject[]> {
  const dir = userDir(userId);
  const files = existsSync(dir) ? await readdir(dir) : [];
  const found = await Promise.all(files.filter((f) => f.endsWith('.amss')).map((f) => readProject(userId, f.slice(0, -'.amss'.length))));
  return found.filter((p): p is StoredProject => p !== null);
}

/** Those with projects. */
export async function projectUsers(): Promise<string[]> {
  if (!existsSync(PROJECTS_DIR)) return [];
  return (await readdir(PROJECTS_DIR, { withFileTypes: true })).filter((d) => d.isDirectory() && /^[\w-]+$/.test(d.name)).map((d) => d.name);
}

/** Under another name first: a power cut must not leave half of it. */
export async function writeProjectMeta(userId: string, id: string, { name, updatedAt, deletedAt }: { name: string; updatedAt: string; deletedAt?: string | null }): Promise<void> {
  const file = fileOf(userId, id, 'json');
  await writeFile(`${file}.tmp`, JSON.stringify({ name, updatedAt, ...(deletedAt ? { deletedAt } : {}) }), 'utf-8');
  await rename(`${file}.tmp`, file);
}

/** For good. The .amss first: while it is there, the project is. */
export async function removeProject(userId: string, id: string): Promise<void> {
  if (!PROJECT_ID.test(id)) return;
  await rm(fileOf(userId, id, 'amss'), { force: true });
  await rm(fileOf(userId, id, 'json'), { force: true });
}
