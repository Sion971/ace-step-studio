// services/library-restore.ts
//
// "Restore a backup" (Settings): the archive of library-backup.ts put back in place.
//
//   1. unpackBackup: the archive is unpacked in data/restore/new and checked; the page shows what it holds. Nothing else changes.
//   2. askForRestore: the user has seen it and wants it. Still nothing changes: a journal (data/restore/journal.json) says so.
//   3. applyRestore, at the next start, before anything opens the database: each part of the library goes to
//      data/before-restore-<date>, and the backup's takes its place. The files are only moved, so it takes an instant.
//
// The journal says where it is. Switched off in the middle, the next start goes on; a move refused (a file in use), everything goes back
// to its place. The journal is written after each move. Nothing is deleted before it is whole somewhere else.
//
// The LoRAs are added: those of the backup take the place of those of the same name, the others stay.
import Database from 'better-sqlite3';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { spawn } from 'child_process';
import path from 'path';
import type { Readable } from 'stream';
import { audioFileOf, type BackupPaths } from './library-backup.js';
import { folderBytes, noRoomFor, type NoRoom } from './disk-space.js';

export interface BackupContents {
  made: string | null;
  version: string | null;
  songs: number;
  playlists: number;
  projects: number;
  loras: string[];
  bytes: number;
  /** Songs whose audio is not in the backup. */
  withoutFile: number;
}
export interface PreviousLibrary { name: string; at: string; bytes: number }
export interface RestoreStatus {
  /** The backup unpacked and checked, waiting for the user or for the next start. */
  checked: BackupContents | null;
  /** The library set aside that will come back, instead of a backup. */
  goingBackTo: string | null;
  asked: boolean;
  failed: string | null;
  previous: PreviousLibrary[];
}

export class RestoreError extends Error {
  constructor(message: string, readonly code: 'not_a_backup' | 'cancelled' | 'busy' | 'not_found') { super(message); }
}

/** `phase`: 'aside', what was there is set aside; 'placed', what comes is in its place. Written once done: between two disks, a move is a
 *  copy, and what exists where does not tell a copy from its original. */
interface Step { staged: string | null; target: string; aside: string; hadTarget: boolean; phase?: 'start' | 'aside' | 'placed' }
interface Journal {
  state: 'checked' | 'asked' | 'swapping' | 'undoing';
  contents?: BackupContents;
  /** The folder of a library set aside, to go back to it. */
  from?: string;
  aside?: string;
  steps?: Step[];
  error?: string;
}

const PREVIOUS = /^before-restore-[\dTZ-]+$/;
const dataDir = (p: BackupPaths) => path.dirname(p.dbPath);
const at = (p: BackupPaths, ...rest: string[]) => path.join(dataDir(p), 'restore', ...rest);

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return null; }
}
const readJournal = (p: BackupPaths) => readJson<Journal>(at(p, 'journal.json'));
/** Under another name first: a journal is whole or is the one before. */
function writeJournal(p: BackupPaths, journal: Journal): void {
  mkdirSync(at(p), { recursive: true });
  writeFileSync(at(p, 'journal.tmp'), JSON.stringify(journal));
  renameSync(at(p, 'journal.tmp'), at(p, 'journal.json'));
}

// ------------------------------------------------------------------------------------------------------------ the backup

let isUnpacking = false;

export async function unpackBackup(archive: Readable, p: BackupPaths): Promise<BackupContents> {
  if (isUnpacking) throw new RestoreError('Another backup is being read.', 'busy');
  isUnpacking = true;
  const folder = at(p, 'new');
  try {
    rmSync(at(p), { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    await untar(archive, folder);
    const contents = readContents(folder);
    writeJournal(p, { state: 'checked', contents });
    return contents;
  } catch (error) {
    rmSync(at(p), { recursive: true, force: true });
    throw error;
  } finally {
    isUnpacking = false;
  }
}

function untar(archive: Readable, folder: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tar = spawn('tar', ['-xf', '-', '-C', folder], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true, env: { ...process.env, LC_ALL: 'C' } });
    let stderr = '';
    let isCut = false;
    tar.stderr.on('data', (d) => { stderr += String(d); });
    tar.on('error', reject);
    tar.stdin.on('error', () => { /* tar stopped reading: its exit code says why */ });
    archive.on('close', () => { if (!archive.readableEnded) { isCut = true; tar.kill(); } });
    archive.on('error', () => { /* 'close' follows */ });
    tar.on('close', (code) => {
      archive.unpipe(tar.stdin);
      archive.resume(); // the page is still sending: it only reads the answer at the end
      if (isCut) reject(new RestoreError('The backup was not sent to the end.', 'cancelled'));
      else if (code === 0) resolve();
      else reject(new RestoreError(`This file is not a library backup, or it is damaged (${stderr.trim().split('\n')[0].slice(0, 200)}).`, 'not_a_backup'));
    });
    archive.pipe(tar.stdin);
  });
}

function refuseLinks(dir: string): void {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const kind = lstatSync(full);
    if (kind.isDirectory()) refuseLinks(full);
    else if (!kind.isFile()) throw new RestoreError(`This file is not a library backup: ${name} is a link.`, 'not_a_backup');
  }
}

const subfolders = (dir: string) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []);

/** Was this table made since there is a bin (3.9.0)? */
const hasBin = (db: Database.Database, table: string): boolean => (db.pragma(`table_info(${table})`) as { name: string }[]).some((c) => c.name === 'deleted_at');

function readContents(folder: string): BackupContents {
  refuseLinks(folder);
  const file = path.join(folder, 'acestep.db');
  if (!existsSync(file)) throw new RestoreError('This file is not a library backup: it has no acestep.db.', 'not_a_backup');
  const audioDir = path.join(folder, 'audio');
  // Until 3.10.0, the songs were under the name of their folder (AUDIO_DIR=/mnt/disk/songs): the only one that is not of the archive.
  const others = subfolders(folder).filter((name) => !['audio', 'studio-projects', 'lora_output'].includes(name));
  if (!existsSync(audioDir) && others.length === 1) renameSync(path.join(folder, others[0]), audioDir);
  mkdirSync(audioDir, { recursive: true });
  let counts: Pick<BackupContents, 'songs' | 'playlists' | 'withoutFile'>;
  let db: Database.Database | null = null;
  try {
    db = new Database(file);
    if (db.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('it is damaged');
    const count = (table: string) => (db!.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    if (count('users') === 0) throw new Error('it is empty');
    // What is in the bin comes too, but is not counted: the library does not show it.
    const shown = hasBin(db, 'songs') ? 'deleted_at IS NULL' : '1';
    const songs = (db.prepare(`SELECT COUNT(*) AS n FROM songs WHERE ${shown}`).get() as { n: number }).n;
    const urls = db.prepare(`SELECT audio_url AS url FROM songs WHERE audio_url LIKE '/audio/%' AND ${shown}`).all() as Array<{ url: string }>;
    counts = { songs, playlists: count('playlists'), withoutFile: urls.filter(({ url }) => !audioFileOf(url, audioDir)).length };
  } catch (error) {
    throw new RestoreError(`The database of this backup cannot be read: ${error instanceof Error ? error.message : error}`, 'not_a_backup');
  } finally {
    db?.close();
  }
  let manifest = '';
  try { manifest = readFileSync(path.join(folder, 'MANIFEST.txt'), 'utf8'); } catch { /* made by hand */ }
  const projects = path.join(folder, 'studio-projects');
  return {
    ...counts,
    made: /^Made: (\S+)/m.exec(manifest)?.[1] ?? null,
    version: /^ACE-Step Studio (\S+)/.exec(manifest)?.[1] ?? null,
    projects: subfolders(projects).flatMap((user) => readdirSync(path.join(projects, user)).filter((f) => f.endsWith('.amss'))
      .filter((f) => !readJson<{ deletedAt?: string }>(path.join(projects, user, f.replace(/\.amss$/, '.json')))?.deletedAt)).length,
    loras: subfolders(path.join(folder, 'lora_output')).filter((name) => name !== '.trash'),
    bytes: folderBytes(folder),
  };
}

// ------------------------------------------------------------------------------------------------------- what the page asks

/** The disk of a folder, there or not yet. */
function diskOf(dir: string): number {
  let probe = path.resolve(dir);
  while (!existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
  return statSync(probe).dev;
}

/** On one disk, files change place and take no room. Songs kept on another one are copied: null when both disks can hold what they get.
 *  `name`: the library set aside to go back to, instead of the backup unpacked. */
export function noRoomToRestore(p: BackupPaths, name?: string, disk = diskOf, room: (bytes: number, folder: string) => NoRoom | null = noRoomFor): NoRoom | null {
  if (name) previousFolder(p, name);
  const dataDisk = disk(dataDir(p));
  const away = new Map<number, { folder: string; more: number }>();
  let toData = 0;
  for (const { staged, target, hadTarget } of plan(p, { state: 'checked', from: name }, '')) {
    const its = disk(target);
    if (its === dataDisk) continue;
    const leaves = hadTarget ? bytesOf(target) : 0; // first, so its room is there for what comes
    const entry = away.get(its) ?? { folder: target, more: 0 };
    entry.more += (staged ? bytesOf(staged) : 0) - leaves;
    away.set(its, entry);
    toData += leaves;
  }
  for (const { folder, more } of away.values()) {
    const noRoom = more > 0 ? room(more, folder) : null;
    if (noRoom) return noRoom;
  }
  return toData > 0 ? room(toData, dataDir(p)) : null;
}

/** Another one after each restore: a page left open meanwhile shows songs, and an account, that are gone (services/presence.ts of the page). */
export function libraryId(p: BackupPaths): string {
  try { return readFileSync(path.join(dataDir(p), 'library-id'), 'utf8').trim() || 'first'; } catch { return 'first'; }
}

export function askForRestore(p: BackupPaths): void {
  const journal = readJournal(p);
  if (journal?.state !== 'checked') throw new RestoreError('No backup is ready to be restored.', 'not_found');
  writeJournal(p, { ...journal, state: 'asked' });
}

export function cancelRestore(p: BackupPaths): void {
  if (isUnpacking) throw new RestoreError('Another backup is being read.', 'busy');
  rmSync(at(p), { recursive: true, force: true });
}

const previousFolder = (p: BackupPaths, name: string): string => {
  const folder = path.join(dataDir(p), name);
  if (!PREVIOUS.test(name) || !existsSync(path.join(folder, 'restore.json'))) throw new RestoreError('This library is no longer there.', 'not_found');
  return folder;
};

export function askToGoBack(p: BackupPaths, name: string): void {
  previousFolder(p, name);
  cancelRestore(p);
  writeJournal(p, { state: 'asked', from: name });
}

export function forgetPrevious(p: BackupPaths, name: string): void {
  const folder = previousFolder(p, name);
  if (readJournal(p)?.from === name) cancelRestore(p);
  rmSync(folder, { recursive: true, force: true });
}

export function restoreStatus(p: BackupPaths): RestoreStatus {
  const journal = readJournal(p);
  const names = existsSync(dataDir(p)) ? readdirSync(dataDir(p)).filter((n) => PREVIOUS.test(n)).sort().reverse() : [];
  return {
    checked: journal?.contents ?? null,
    goingBackTo: journal?.from ?? null,
    asked: journal ? journal.state !== 'checked' : false,
    failed: readJson<{ error: string }>(at(p, 'failed.json'))?.error ?? null,
    previous: names.flatMap((name) => {
      const made = readJson<{ at: string }>(path.join(dataDir(p), name, 'restore.json'));
      return made ? [{ name, at: made.at, bytes: folderBytes(path.join(dataDir(p), name)) }] : [];
    }),
  };
}

// ----------------------------------------------------------------------------------------------------------- the next start

const bytesOf = (full: string): number => (statSync(full).isDirectory() ? folderBytes(full) : statSync(full).size);
const isEmptyFolder = (full: string): boolean => statSync(full).isDirectory() && readdirSync(full).length === 0;
/** There, and more than the empty folder run.sh makes for the songs before the Studio starts. */
const isThere = (full: string): boolean => existsSync(full) && !isEmptyFolder(full);
const hasFiles = (full: string): boolean => existsSync(full)
  && (!statSync(full).isDirectory() || readdirSync(full).some((name) => hasFiles(path.join(full, name))));

/** Deletes what is whole elsewhere. Under another name first: half deleted, it must not pass for the whole. */
function drop(full: string): void {
  if (existsSync(`${full}.moved`)) rmSync(`${full}.moved`, { recursive: true, force: true });
  renameSync(full, `${full}.moved`);
  try { rmSync(`${full}.moved`, { recursive: true, force: true }); } catch { /* a file in use: tidy() tries again */ }
}

/** From one place to another, on another disk too. Asked again after a cut, it goes on: `to` only exists once it is whole. */
function move(from: string, to: string): void {
  if (!existsSync(from)) return; // done
  if (isThere(to)) {
    if (bytesOf(to) !== bytesOf(from)) throw new Error(`${to} is in the way`);
    drop(from); // copied to the end; the original was left
    return;
  }
  if (existsSync(to)) rmdirSync(to);
  mkdirSync(path.dirname(to), { recursive: true });
  try {
    renameSync(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    rmSync(`${to}.copying`, { recursive: true, force: true });
    cpSync(from, `${to}.copying`, { recursive: true, preserveTimestamps: true });
    renameSync(`${to}.copying`, to);
    drop(from);
  }
}

/** Closes the journal of the database, which holds its last writes. False when another Studio has it open. */
function isDatabaseFree(file: string): boolean {
  if (!existsSync(file)) return true;
  let db: Database.Database | null = null;
  try {
    db = new Database(file, { timeout: 1000 });
    db.pragma('journal_mode = DELETE');
    return true;
  } catch (error) {
    return !/^SQLITE_BUSY/.test((error as { code?: string }).code ?? ''); // a damaged one is replaced as well
  } finally {
    db?.close();
  }
}

function plan(p: BackupPaths, journal: Journal, aside: string): Step[] {
  const step = (staged: string | null, target: string, name: string): Step => {
    const real = existsSync(target) ? realpathSync(target) : target;
    return { staged, target: real, aside: path.join(aside, name), hadTarget: existsSync(real), phase: 'start' };
  };
  const from = journal.from ? path.join(dataDir(p), journal.from) : at(p, 'new');
  const staged = (name: string) => (existsSync(path.join(from, name)) ? path.join(from, name) : null);
  const steps = [
    // A damaged database keeps these: they go with it.
    step(staged('acestep.db-wal'), `${p.dbPath}-wal`, 'acestep.db-wal'),
    step(staged('acestep.db-shm'), `${p.dbPath}-shm`, 'acestep.db-shm'),
    step(staged('acestep.db'), p.dbPath, 'acestep.db'),
    step(staged('audio'), p.audioDir, 'audio'),
    step(staged('studio-projects'), p.projectsDir, 'studio-projects'),
    // One by one in the bin too: that of here is kept.
    ...subfolders(path.join(from, 'lora_output')).flatMap((name) => (name === '.trash' ? readdirSync(path.join(from, 'lora_output', name)).map((id) => `${name}/${id}`) : [name])).map((name) => step(path.join(from, 'lora_output', name), path.join(p.loraDir, name), `lora_output/${name}`)),
  ];
  return steps.filter((s) => s.staged || s.hadTarget);
}

/** A journal of 3.8.0 or before has no phase: what exists says it, as it did then. */
const phaseOf = ({ phase, staged, target, aside }: Step) =>
  phase ?? (staged && !existsSync(staged) ? 'placed' : existsSync(aside) && !isThere(target) ? 'aside' : 'start');

function forward(step: Step, save: () => void): void {
  const { staged, target, aside, hadTarget } = step;
  step.phase = phaseOf(step);
  if (step.phase === 'start') {
    if (hadTarget) move(target, aside);
    step.phase = 'aside';
    save();
  }
  if (step.phase === 'aside') {
    if (staged) move(staged, target);
    step.phase = 'placed';
    save();
  }
}

function back(step: Step, save: () => void): void {
  const { staged, target, aside, hadTarget } = step;
  step.phase = phaseOf(step);
  if (step.phase === 'placed') {
    if (staged) move(target, staged);
    step.phase = 'aside';
    save();
  }
  if (step.phase === 'aside') {
    // Nothing aside although something was there: it is back already.
    if (!hadTarget || existsSync(aside)) {
      if (isThere(target)) {
        if (staged && !existsSync(staged)) move(target, staged);
        else drop(target); // a copy: what it was made from is still there, staged or aside
      }
      if (hadTarget) move(aside, target);
    }
    step.phase = 'start';
    save();
  }
  if (existsSync(aside)) {
    if (isThere(target)) drop(aside); // copied aside, and never taken from its place
    else move(aside, target);
  }
}

/** The copies cut short, and what could not be deleted at once. What is still in use is written down, for a later start. */
function tidy(p: BackupPaths, steps: Step[]): void {
  const left: string[] = [];
  for (const place of steps.flatMap(({ staged, target, aside }) => [staged, target, aside])) {
    if (!place) continue;
    left.push(`${place}.copying`, `${place}.moved`);
  }
  removeLeft(p, left);
}

/** The 30 days of the bin start again: in an old backup, or a library set aside long ago, they are over, and what the user came to fetch would
 *  leave for good at this very start. */
function restartBin(p: BackupPaths): void {
  let db: Database.Database | null = null;
  try {
    db = new Database(p.dbPath);
    for (const table of ['songs', 'reference_tracks']) {
      if (hasBin(db, table)) db.exec(`UPDATE ${table} SET deleted_at = datetime('now') WHERE deleted_at IS NOT NULL`);
    }
    const loraBin = path.join(p.loraDir, '.trash');
    for (const folder of [...subfolders(p.projectsDir).map((user) => path.join(p.projectsDir, user)), ...(existsSync(loraBin) ? [loraBin] : [])]) {
      for (const name of readdirSync(folder).filter((f) => f.endsWith('.json'))) {
        const file = path.join(folder, name);
        const note = readJson<{ deletedAt?: string }>(file);
        if (!note?.deletedAt) continue;
        writeFileSync(`${file}.tmp`, JSON.stringify({ ...note, deletedAt: new Date().toISOString() }));
        renameSync(`${file}.tmp`, file);
      }
    }
  } catch (error) {
    console.warn('[Restore] the dates of the bin could not be renewed:', error instanceof Error ? error.message : error);
  } finally {
    db?.close();
  }
}

const leftFile = (p: BackupPaths) => path.join(dataDir(p), 'restore-left.json');
function removeLeft(p: BackupPaths, places: string[]): void {
  const inUse = places.filter((place) => {
    try { rmSync(place, { recursive: true, force: true }); return false; } catch { return true; }
  });
  if (inUse.length) writeFileSync(leftFile(p), JSON.stringify(inUse));
  else rmSync(leftFile(p), { force: true });
}

const EMPTIED = 'emptied.json';
/** What a folder held is elsewhere. One of its files in use (Windows) must not stop the Studio: it is marked, and goes at a later start. */
function discard(folder: string): void {
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch (error) {
    console.warn(`[Restore] ${folder} is in use, it will be removed at a later start:`, error instanceof Error ? error.message : error);
    try {
      writeFileSync(path.join(folder, EMPTIED), '{}');
      unlinkSync(path.join(folder, 'restore.json')); // no longer a library to go back to
    } catch { /* gone, or not there */ }
  }
}

function discardEmptied(p: BackupPaths): void {
  if (!existsSync(dataDir(p))) return;
  for (const name of readdirSync(dataDir(p))) if (PREVIOUS.test(name) && existsSync(path.join(dataDir(p), name, EMPTIED))) discard(path.join(dataDir(p), name));
}

/** The journal first: without it, what is left of the folder means nothing. */
function closeJournal(p: BackupPaths): void {
  if (existsSync(at(p, 'journal.json'))) unlinkSync(at(p, 'journal.json'));
  discard(at(p));
}

/**
 * Makes the restore asked, if there is one, or finishes the one that was cut short. Before the database is opened. Throws only when files
 * can go neither forward nor back: the Studio must not start on what is left.
 * `switchedOff` (tests): a move refused is the computer that stops, nothing is put back.
 */
export function applyRestore(p: BackupPaths, { switchedOff = false } = {}): void {
  discardEmptied(p);
  const left = readJson<string[]>(leftFile(p));
  if (left) removeLeft(p, left.filter((place) => /\.(copying|moved)$/.test(place)));
  let journal = readJournal(p);
  if (!journal) {
    discard(at(p, 'new')); // a backup whose reading was cut short
    return;
  }
  if (journal.state === 'checked') return;
  if (journal.state === 'asked') {
    if (!isDatabaseFree(p.dbPath)) {
      console.warn('[Restore] another Studio is still open: the backup will be restored at the next start.');
      return;
    }
    const aside = path.join(dataDir(p), `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    journal = { ...journal, state: 'swapping', aside, steps: plan(p, journal, aside) };
    writeJournal(p, journal);
  }
  const steps = journal.steps ?? [];
  const aside = journal.aside!;
  const save = () => writeJournal(p, journal!); // the steps are part of it
  const keepAside = () => {
    mkdirSync(aside, { recursive: true });
    writeFileSync(path.join(aside, 'restore.json'), JSON.stringify({ at: new Date().toISOString() }));
  };
  if (journal.state === 'swapping') {
    try {
      console.log('[Restore] putting the library in place…');
      steps.forEach((step) => forward(step, save));
    } catch (error) {
      if (switchedOff) throw error;
      journal = { ...journal, state: 'undoing', error: error instanceof Error ? error.message : String(error) };
      writeJournal(p, journal);
    }
  }
  if (journal.state === 'undoing') {
    [...steps].reverse().forEach((step) => back(step, save));
    tidy(p, steps);
    if (hasFiles(aside)) keepAside(); // everything went back; should something be left all the same, it is kept, and the Settings show it
    else discard(aside);
    closeJournal(p);
    mkdirSync(at(p), { recursive: true });
    writeFileSync(at(p, 'failed.json'), JSON.stringify({ error: journal.error ?? '' }));
    console.error(`[Restore] it failed, and the library is as it was: ${journal.error}`);
    return;
  }
  tidy(p, steps);
  keepAside();
  writeFileSync(path.join(dataDir(p), 'library-id'), path.basename(aside));
  restartBin(p);
  if (journal.from) discard(path.join(dataDir(p), journal.from));
  closeJournal(p);
  console.log(`[Restore] done. The library of before is in ${aside}`);
}
