// services/lora-trash.ts
//
// The bin of LoRAs. One that is deleted moves to lora_output/.trash/<id>, out of the menu, with a note beside it (<id>.json: its name, who
// deleted it, when), written first. One of the catalog is not kept: it downloads again. song-trash.ts shows them with the songs.
import { randomUUID } from 'crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import { folderBytes } from './disk-space.js';
import { isFromHub } from './library-backup.js';
import { LORA_DIR } from './library-paths.js';
import { listAvailableLoras } from './lora-available.js';

const BIN = path.join(LORA_DIR, '.trash');
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const noteOf = (id: string) => path.join(BIN, `${id}.json`);

export interface TrashedLora { id: string; name: string; userId: string; deletedAt: string; bytes: number }

/** null: not a LoRA of the menu. */
export function trashLora(userId: string, name: string): { trashed: boolean } | null {
  if (!listAvailableLoras(LORA_DIR).some((lora) => lora.name === name)) return null;
  const from = path.join(LORA_DIR, name);
  const id = randomUUID();
  mkdirSync(BIN, { recursive: true });
  if (isFromHub(from)) {
    renameSync(from, path.join(BIN, id)); // in one go: half deleted, it would still be in the menu
    try { rmSync(path.join(BIN, id), { recursive: true, force: true }); } catch { /* in use: without a note, sweepLoraBin takes it later */ }
    return { trashed: false };
  }
  writeFileSync(noteOf(id), JSON.stringify({ name, userId, deletedAt: new Date().toISOString() }));
  try {
    renameSync(from, path.join(BIN, id));
  } catch (error) {
    rmSync(noteOf(id), { force: true });
    throw error;
  }
  return { trashed: true };
}

export function lorasInBin(): TrashedLora[] {
  if (!existsSync(BIN)) return [];
  return readdirSync(BIN).filter((id) => ID.test(id)).flatMap((id) => {
    try {
      const { name, userId: owner, deletedAt } = JSON.parse(readFileSync(noteOf(id), 'utf8')) as Record<string, unknown>;
      if (typeof name !== 'string' || typeof owner !== 'string' || typeof deletedAt !== 'string') return [];
      return [{ id, name, userId: owner, deletedAt, bytes: folderBytes(path.join(BIN, id)) }];
    } catch {
      return [];
    }
  });
}

/** Under its name, or the next free one ("final-2"): a new LoRA may have taken it since. */
export function restoreLora(id: string, wanted: string): void {
  const base = path.basename(wanted);
  let name = base;
  for (let n = 2; existsSync(path.join(LORA_DIR, name)); n++) name = `${base}-${n}`;
  renameSync(path.join(BIN, id), path.join(LORA_DIR, name));
  try { rmSync(noteOf(id), { force: true }); } catch { /* it is back: sweepLoraBin takes the note later */ }
}

/** For good. The folder first: while it is there with its note, it is in the bin. */
export function removeLora(id: string): void {
  if (!ID.test(id)) return;
  rmSync(path.join(BIN, id), { recursive: true, force: true });
  rmSync(noteOf(id), { force: true });
}

/** What a stop halfway leaves: a folder without its note, a note without its folder. */
export function sweepLoraBin(): void {
  if (!existsSync(BIN)) return;
  const names = new Set(readdirSync(BIN));
  for (const name of names) {
    if (names.has(name.endsWith('.json') ? name.slice(0, -'.json'.length) : `${name}.json`)) continue;
    try { rmSync(path.join(BIN, name), { recursive: true, force: true }); } catch { /* in use: another day */ }
  }
}
