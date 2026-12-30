// @vitest-environment node
// A library restored from its backup, the change made at the next start. A real archive, a real tar, real databases.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { writeLibraryBackup } from './library-backup.js';

// The real moves, which a test can stop after so many: a computer switched off (nothing more happens), or a move refused.
const cut = vi.hoisted(() => ({ after: Infinity, moves: 0, elsewhere: false, locked: '' }));
vi.mock('fs', async (orig) => {
  const fs = await orig<typeof import('fs')>();
  return { ...fs, rmSync: (full: string, options?: object) => {
    if (cut.locked && String(full).includes(cut.locked)) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    fs.rmSync(full, options);
  }, renameSync: (from: string, to: string) => {
    if (String(to).endsWith('journal.json')) return fs.renameSync(from, to);
    if (cut.moves++ >= cut.after) throw Object.assign(new Error('refused'), { code: 'EPERM' });
    if (cut.elsewhere && path.dirname(from) !== path.dirname(to)) throw Object.assign(new Error('other disk'), { code: 'EXDEV' });
    fs.renameSync(from, to);
  } };
});
const { applyRestore, askForRestore, libraryId, noRoomToRestore, askToGoBack, cancelRestore, forgetPrevious, restoreStatus, unpackBackup } = await import('./library-restore.js');

let root = '';
const install = (name: string) => ({
  dbPath: path.join(root, name, 'data/acestep.db'), audioDir: path.join(root, name, 'public/audio'),
  projectsDir: path.join(root, name, 'data/studio-projects'), loraDir: path.join(root, name, 'engine/lora_output'),
});
type Paths = ReturnType<typeof install>;
const put = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const fill = (p: Paths, who: string) => {
  mkdirSync(path.dirname(p.dbPath), { recursive: true });
  const db = new Database(p.dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE users (id TEXT); CREATE TABLE playlists (id TEXT); CREATE TABLE songs (id TEXT, title TEXT, audio_url TEXT);
    INSERT INTO users VALUES ('u'); INSERT INTO playlists VALUES ('p'); INSERT INTO songs VALUES ('1', '${who}', '/audio/${who}.mp3'), ('2', 'lost', '/audio/lost.mp3');`);
  db.close();
  put(path.join(p.audioDir, `${who}.mp3`), who);
  put(path.join(p.projectsDir, 'u/a.amss'), who);
  put(path.join(p.loraDir, 'voice/adapter.safetensors'), who);
  put(path.join(p.loraDir, `only-${who}/adapter.safetensors`), who);
};
const titleOf = (p: Paths) => { const db = new Database(p.dbPath); try { return (db.prepare("SELECT title FROM songs WHERE id = '1'").get() as { title: string }).title; } finally { db.close(); } };
/** What each part of the library holds. */
const look = (p: Paths) => ({
  db: titleOf(p), audio: readdirSync(p.audioDir), project: readFileSync(path.join(p.projectsDir, 'u/a.amss'), 'utf8'),
  voice: readFileSync(path.join(p.loraDir, 'voice/adapter.safetensors'), 'utf8'), loras: readdirSync(p.loraDir).sort(),
});
const NEW = { db: 'new', audio: ['new.mp3'], project: 'new', voice: 'new', loras: ['only-new', 'only-old', 'voice'] };
const OLD = { db: 'old', audio: ['old.mp3'], project: 'old', voice: 'old', loras: ['only-old', 'voice'] };

let here: Paths;
let archive = '';
beforeEach(async () => {
  cut.after = Infinity; cut.moves = 0; cut.elsewhere = false; cut.locked = '';
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
  root = mkdtempSync(path.join(tmpdir(), 'restore-'));
  const other = install('other');
  fill(other, 'new');
  archive = path.join(root, 'backup.tar');
  const db = new Database(other.dbPath);
  await writeLibraryBackup({ ...other, db, version: '3.6.2', now: new Date('2026-12-01T10:00:00Z') }, createWriteStream(archive));
  db.close();
  here = install('here');
  fill(here, 'old');
});
afterEach(() => { vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); });
const unpack = (file = archive) => unpackBackup(createReadStream(file), here);

describe('a backup chosen', () => {
  it('is unpacked aside and described, and nothing changes, not even at the next start, until it is asked', async () => {
    const info = await unpack();
    expect(info).toMatchObject({ made: '2026-12-01T10:00:00.000Z', version: '3.6.2', songs: 2, playlists: 1, projects: 1, loras: ['only-new', 'voice'], withoutFile: 1 });
    expect(info.bytes).toBeGreaterThan(1000);
    expect(restoreStatus(here)).toMatchObject({ checked: info, asked: false, previous: [] });
    applyRestore(here);
    expect(look(here)).toEqual(OLD);
    cancelRestore(here);
    expect(restoreStatus(here).checked).toBeNull();
    expect(existsSync(path.join(root, 'here/data/restore/new'))).toBe(false);
  });

  it('is refused when it is something else, cut short, or without a library', async () => {
    writeFileSync(path.join(root, 'x.tar'), 'not a tar at all'.repeat(100));
    writeFileSync(path.join(root, 'half.tar'), readFileSync(archive).subarray(0, Math.floor(statSync(archive).size / 2)));
    put(path.join(root, 'z/acestep.db'), 'not a database, not a database, not a database');
    execFileSync('tar', ['-cf', path.join(root, 'z.tar'), '-C', path.join(root, 'z'), 'acestep.db']);
    put(path.join(root, 'y/hello.txt'), 'x');
    execFileSync('tar', ['-cf', path.join(root, 'y.tar'), '-C', path.join(root, 'y'), 'hello.txt']);
    for (const name of ['x', 'half', 'z', 'y']) {
      await expect(unpack(path.join(root, `${name}.tar`)), name).rejects.toMatchObject({ code: 'not_a_backup' });
      expect(restoreStatus(here).checked, name).toBeNull();
      expect(existsSync(path.join(root, 'here/data/restore/new')), name).toBe(false);
    }
    expect(look(here)).toEqual(OLD);
  });

  it.skipIf(process.platform === 'win32')('is refused when it holds a link: a backup has none, and one could lead outside', async () => {
    const dir = path.join(root, 'l');
    mkdirSync(dir);
    execFileSync('tar', ['-xf', archive, '-C', dir]);
    symlinkSync('new.mp3', path.join(dir, 'audio/new2.mp3'));
    execFileSync('tar', ['-cf', path.join(root, 'l.tar'), '-C', dir, '.']);
    await expect(unpack(path.join(root, 'l.tar'))).rejects.toMatchObject({ code: 'not_a_backup' });
  });

  it('leaves nothing when the sending stops', async () => {
    const half = new Readable({ read() {} });
    half.push(readFileSync(archive).subarray(0, 2000));
    setTimeout(() => half.destroy(), 50);
    await expect(unpackBackup(half, here)).rejects.toMatchObject({ code: 'cancelled' });
    expect(existsSync(path.join(root, 'here/data/restore/new'))).toBe(false);
  });
});

describe('the restore, at the next start', () => {
  const ask = async () => { await unpack(); askForRestore(here); };

  it('puts the backup in place, the library of before aside, whole', async () => {
    await ask();
    expect(look(here)).toEqual(OLD);
    applyRestore(here);
    expect(look(here)).toEqual(NEW);
    const { checked, previous, failed } = restoreStatus(here);
    expect([checked, failed, previous.length]).toEqual([null, null, 1]);
    const aside = path.join(root, 'here/data', previous[0].name);
    expect(readFileSync(path.join(aside, 'audio/old.mp3'), 'utf8')).toBe('old');
    expect(titleOf({ ...here, dbPath: path.join(aside, 'acestep.db') })).toBe('old');
    applyRestore(here); // the start after that
    expect(look(here)).toEqual(NEW);
  });

  it('can be gone back from, and the library aside can be deleted', async () => {
    await ask();
    applyRestore(here);
    askToGoBack(here, restoreStatus(here).previous[0].name);
    expect(restoreStatus(here).asked).toBe(true);
    applyRestore(here);
    expect(look(here)).toEqual({ ...OLD, loras: ['only-new', 'only-old', 'voice'] });
    const { previous } = restoreStatus(here);
    expect(previous).toHaveLength(1); // the backup's, now aside in its turn
    forgetPrevious(here, previous[0].name);
    expect(restoreStatus(here).previous).toEqual([]);
    expect(() => forgetPrevious(here, '../here')).toThrow();
    expect(() => askToGoBack(here, 'studio-projects')).toThrow();
  });

  it('waits while another Studio has the library open', async () => {
    await ask();
    const open = new Database(here.dbPath);
    open.prepare('SELECT 1 FROM songs').get();
    applyRestore(here);
    expect(look(here)).toEqual(OLD);
    expect(restoreStatus(here).asked).toBe(true);
    open.close();
    applyRestore(here);
    expect(look(here)).toEqual(NEW);
  });

  it('takes the last writes of a Studio that crashed with the library of before', async () => {
    await ask();
    const { createRequire } = await import('node:module');
    const sqlite = createRequire(import.meta.url).resolve('better-sqlite3');
    spawnSync(process.execPath, ['-e', `const D = require(${JSON.stringify(sqlite)}); const d = new D(${JSON.stringify(here.dbPath)});
      d.pragma('journal_mode = WAL'); d.exec("UPDATE songs SET title = 'last' WHERE id = '1'"); process.kill(process.pid, 'SIGKILL');`]);
    expect(existsSync(`${here.dbPath}-wal`)).toBe(true);
    applyRestore(here);
    expect(look(here)).toEqual(NEW);
    const { previous } = restoreStatus(here);
    expect(titleOf({ ...here, dbPath: path.join(root, 'here/data', previous[0].name, 'acestep.db') })).toBe('last');
  });

  // The computer is switched off after each move in turn: at the next start, the restore goes on.
  it('cut short at any point: the next start finishes it', async () => {
    for (let n = 0; n < 8; n++) {
      rmSync(path.join(root, 'here'), { recursive: true, force: true });
      fill(here, 'old');
      cut.after = Infinity;
      await ask();
      cut.moves = 0; cut.after = n;
      try { applyRestore(here, { switchedOff: true }); } catch { /* the computer went off */ }
      cut.after = Infinity;
      applyRestore(here);
      expect(look(here), `switched off at move ${n}`).toEqual(NEW);
      expect(restoreStatus(here).previous).toHaveLength(1);
    }
  });

  // Each move in turn is refused: the library of before is whole again, and the page says that it failed.
  it('a move refused: the library of before comes back whole', async () => {
    let stops = 0;
    for (let n = 0; ; n++) {
      rmSync(path.join(root, 'here'), { recursive: true, force: true });
      fill(here, 'old');
      cut.after = Infinity;
      await ask();
      cut.moves = 0; cut.after = n;
      const real = cut.after;
      let threw = false;
      try { applyRestore(here); } catch { threw = true; } // nothing can be moved any more, not even back: the start stops there
      const done = cut.moves <= real;
      cut.after = Infinity;
      if (threw) applyRestore(here); // started again
      if (done) { expect(look(here)).toEqual(NEW); break; }
      stops++;
      expect(look(here), `stopped at move ${n}`).toEqual(OLD);
      expect(restoreStatus(here).failed, `stopped at move ${n}`).toMatch(/refused/);
      expect(readdirSync(path.join(root, 'here/data')).filter((f) => f.startsWith('before-'))).toEqual([]);
    }
    expect(stops).toBeGreaterThan(6);
  });

  // The audio on another disk than the data: a move is a copy, then the original goes. Between the two, both are there: the library of
  // before was then deleted while the page said "as it was" (2026-12-30).
  it('on several disks, switched off at any point: the next start finishes it, and nothing of before is lost', async () => {
    for (let n = 0; ; n++) {
      rmSync(path.join(root, 'here'), { recursive: true, force: true });
      fill(here, 'old');
      cut.after = Infinity; cut.elsewhere = false;
      await ask();
      cut.elsewhere = true; cut.moves = 0; cut.after = n;
      let isWhole = true;
      try { applyRestore(here, { switchedOff: true }); } catch { isWhole = false; }
      cut.after = Infinity;
      mkdirSync(here.audioDir, { recursive: true }); // as run.sh does before the Studio starts
      applyRestore(here);
      expect(look(here), `switched off at move ${n}`).toEqual(NEW);
      const [previous] = restoreStatus(here).previous;
      expect(readdirSync(path.join(root, 'here/data', previous.name, 'audio')), `switched off at move ${n}`).toEqual(['old.mp3']);
      expect(readdirSync(path.join(root, 'here/public')), `switched off at move ${n}`).toEqual(['audio']);
      if (isWhole) break;
    }
  });

  it('on several disks, a move refused: the library of before comes back whole', async () => {
    let stops = 0;
    for (let n = 0; ; n++) {
      rmSync(path.join(root, 'here'), { recursive: true, force: true });
      fill(here, 'old');
      cut.after = Infinity; cut.elsewhere = false;
      await ask();
      cut.elsewhere = true; cut.moves = 0; cut.after = n;
      let threw = false;
      try { applyRestore(here); } catch { threw = true; }
      const isWhole = cut.moves <= n;
      cut.after = Infinity;
      if (threw) applyRestore(here);
      if (isWhole) break;
      stops++;
      const { failed, previous } = restoreStatus(here);
      expect(failed, `refused at move ${n}`).not.toBeNull();
      expect(look(here), `refused at move ${n}`).toEqual(OLD);
      expect(previous, `refused at move ${n}`).toEqual([]);
      expect(readdirSync(path.join(root, 'here/public')), `refused at move ${n}`).toEqual(['audio']);
    }
    expect(stops).toBeGreaterThan(10);
  });

  it('on several disks, it copies', async () => {
    await ask();
    cut.elsewhere = true;
    applyRestore(here);
    expect(look(here)).toEqual(NEW);
    expect(readdirSync(path.join(root, 'here/public'))).toEqual(['audio']);
  });

  it('says that the library is another one, for the pages left open', async () => {
    const before = libraryId(here);
    await ask();
    expect(libraryId(here)).toBe(before);
    applyRestore(here);
    expect(libraryId(here)).not.toBe(before);
  });

  it('on several disks, asks for the room of the copies: what comes on its disk, what goes on the disk of the data', async () => {
    writeFileSync(path.join(here.audioDir, 'small.mp3'), 'x'); // 4 bytes here
    const bigger = path.join(root, 'here/data/restore/new/audio/more.mp3');
    await unpack();
    writeFileSync(bigger, '1234567'); // 10 in the backup
    const disk = (dir: string) => (dir.startsWith(path.dirname(here.audioDir)) ? 2 : 1);
    const asked: [number, string][] = [];
    const note = (bytes: number, folder: string) => { asked.push([bytes, folder]); return null; };
    noRoomToRestore(here, undefined, disk, note);
    // The songs of before leave their disk first, for that of the data.
    expect(asked).toEqual([[6, here.audioDir], [4, path.dirname(here.dbPath)]]);
    asked.length = 0;
    noRoomToRestore(here, undefined, () => 1, note);
    expect(asked).toEqual([]);
  });

  describe('the bin of the library that comes', () => {
    /** Two months ago, in the other library: a song and a project deleted. */
    const withBin = async () => {
      const other = install('other');
      const db = new Database(other.dbPath);
      put(path.join(other.loraDir, '.trash/id-new/adapter.safetensors'), 'binned');
      put(path.join(other.loraDir, '.trash/id-new.json'), JSON.stringify({ name: 'rap', userId: 'u', deletedAt: '2026-10-01T10:00:00Z' }));
      db.exec(`ALTER TABLE songs ADD COLUMN deleted_at TEXT; INSERT INTO songs VALUES ('3', 'binned', '/audio/binned.mp3', '2026-10-01 10:00:00');
        CREATE TABLE reference_tracks (id TEXT, deleted_at TEXT); INSERT INTO reference_tracks VALUES ('t', '2026-10-01 10:00:00'), ('kept', NULL)`);
      put(path.join(other.projectsDir, 'u/b.amss'), 'b');
      put(path.join(other.projectsDir, 'u/b.json'), JSON.stringify({ name: 'b', updatedAt: 'x', deletedAt: '2026-10-01T10:00:00Z' }));
      await writeLibraryBackup({ ...other, db, version: '3.9.0' }, createWriteStream(archive));
      db.close();
    };

    it('is not counted in what the page announces', async () => {
      await withBin();
      expect(await unpack()).toMatchObject({ songs: 2, withoutFile: 1, projects: 1, loras: ['only-new', 'voice'] });
    });

    it('starts its 30 days again: what is brought back from an old backup must not leave at once', async () => {
      put(path.join(here.loraDir, '.trash/id-old/adapter.safetensors'), 'here');
      put(path.join(here.loraDir, '.trash/id-old.json'), '{}');
      await withBin();
      await ask();
      applyRestore(here);
      const db = new Database(here.dbPath);
      const ages = (table: string) => db.prepare(`SELECT julianday('now') - julianday(deleted_at) AS age FROM ${table} ORDER BY id`).pluck().all() as (number | null)[];
      expect(ages('songs').map((age) => age === null || age < 1)).toEqual([true, true, true]);
      expect(ages('songs')[2]).not.toBeNull();
      expect(ages('reference_tracks')[0]).toBeNull();
      expect(ages('reference_tracks')[1]).toBeLessThan(1);
      db.close();
      const note = JSON.parse(readFileSync(path.join(here.projectsDir, 'u/b.json'), 'utf8')) as { name: string; deletedAt: string };
      expect(readFileSync(path.join(here.loraDir, '.trash/id-new/adapter.safetensors'), 'utf8')).toBe('binned');
      expect(readFileSync(path.join(here.loraDir, '.trash/id-old/adapter.safetensors'), 'utf8')).toBe('here'); // the bin here is kept
      const lora = JSON.parse(readFileSync(path.join(here.loraDir, '.trash/id-new.json'), 'utf8')) as { deletedAt: string };
      expect(Date.now() - Date.parse(lora.deletedAt)).toBeLessThan(60_000);
      expect(note.name).toBe('b');
      expect(Date.now() - Date.parse(note.deletedAt)).toBeLessThan(60_000);
    });
  });

  it('going back, a file of the emptied folder that is in use does not stop the Studio; the folder goes at a later start', async () => {
    await ask();
    applyRestore(here);
    const [{ name }] = restoreStatus(here).previous;
    askToGoBack(here, name);
    cut.locked = name;
    expect(() => applyRestore(here)).not.toThrow();
    expect(look(here).db).toBe('old');
    expect(restoreStatus(here).previous.map((p) => p.name)).not.toContain(name);
    expect(() => applyRestore(here)).not.toThrow(); // still in use
    cut.locked = '';
    applyRestore(here);
    expect(existsSync(path.join(root, 'here/data', name))).toBe(false);
    expect(look(here).db).toBe('old');
  });

  it('on several disks, a former file in use is removed at a later start', async () => {
    await ask();
    cut.elsewhere = true; cut.locked = 'audio.moved';
    applyRestore(here);
    expect(look(here)).toEqual(NEW);
    const left = () => readdirSync(path.join(root, 'here/public'));
    expect(left()).toContain('audio.moved');
    applyRestore(here); // still in use
    expect(left()).toContain('audio.moved');
    cut.locked = '';
    applyRestore(here);
    expect(left()).toEqual(['audio']);
    expect(look(here)).toEqual(NEW);
  });

  describe('a library kept in folders of other names, or behind links', () => {
    const backup = async (from: Paths, file: string) => {
      const db = new Database(from.dbPath);
      await writeLibraryBackup({ ...from, db, version: '3.10.0' }, createWriteStream(file));
      db.close();
    };
    const names = (file: string) => execFileSync('tar', ['-tvf', file], { encoding: 'utf8' });

    it('comes back with its songs and projects (AUDIO_DIR=/mnt/disk/songs)', async () => {
      const other = install('other');
      const moved = { ...other, audioDir: path.join(root, 'disk/songs'), projectsDir: path.join(root, 'disk/my projects') };
      mkdirSync(path.join(root, 'disk'));
      renameSync(other.audioDir, moved.audioDir);
      renameSync(other.projectsDir, moved.projectsDir);
      await backup(moved, archive);
      expect(await unpack()).toMatchObject({ songs: 2, withoutFile: 1, projects: 1 });
      askForRestore(here);
      applyRestore(here);
      expect(look(here)).toEqual(NEW);
    });

    it('an archive of 3.10.0 or before, with the songs under that other name, is read all the same', async () => {
      const folder = path.join(root, 'old-archive');
      mkdirSync(folder);
      execFileSync('tar', ['-xf', archive, '-C', folder]);
      renameSync(path.join(folder, 'audio'), path.join(folder, 'songs'));
      execFileSync('tar', ['-cf', archive, '-C', folder, ...readdirSync(folder)]);
      expect(await unpack()).toMatchObject({ withoutFile: 1 });
      askForRestore(here);
      applyRestore(here);
      expect(look(here).audio).toEqual(['new.mp3']);
    });

    it('a folder with nothing to take does not stop the export: a first project being sent, a LoRA with one broken link', async () => {
      const other = install('other');
      for (const dir of [other.projectsDir, other.loraDir]) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir); }
      put(path.join(other.projectsDir, 'u1/.upload-1.tmp'), 'half');
      mkdirSync(path.join(other.loraDir, 'broken'));
      symlinkSync(path.join(root, 'nowhere'), path.join(other.loraDir, 'broken/adapter_model.safetensors'));
      await backup(other, archive);
      expect(names(archive)).toContain('acestep.db');
      expect(names(archive)).not.toMatch(/upload|broken/);
      expect(await unpack()).toMatchObject({ projects: 0, loras: [] });
    });

    it('takes what a link leads to, never the link, which a restore refuses; a broken one is left out', async () => {
      const other = install('other');
      const far = path.join(root, 'far');
      put(path.join(far, 'adapter.safetensors'), 'far');
      symlinkSync(far, path.join(other.loraDir, 'linked'));
      mkdirSync(path.join(other.loraDir, '.trash'));
      symlinkSync(far, path.join(other.loraDir, '.trash/id1'));
      put(path.join(other.loraDir, '.trash/id1.json'), '{}');
      put(path.join(other.loraDir, 'weights-linked/adapter_config.json'), '{}');
      symlinkSync(path.join(far, 'adapter.safetensors'), path.join(other.loraDir, 'weights-linked/adapter_model.safetensors'));
      symlinkSync(path.join(root, 'nowhere'), path.join(other.loraDir, 'weights-linked/broken'));
      symlinkSync(other.loraDir, path.join(other.loraDir, 'weights-linked/loop'));
      await backup(other, archive);
      expect(names(archive)).not.toMatch(/^l/m);
      expect(names(archive)).not.toContain('broken');
      expect((await unpack()).loras).toEqual(['linked', 'only-new', 'voice', 'weights-linked']);
      askForRestore(here);
      applyRestore(here);
      for (const f of ['linked/adapter.safetensors', '.trash/id1/adapter.safetensors', 'weights-linked/adapter_model.safetensors']) expect(readFileSync(path.join(here.loraDir, f), 'utf8'), f).toBe('far');
    });
  });
});
