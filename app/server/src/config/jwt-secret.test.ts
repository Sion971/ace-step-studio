// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadJwtSecret, PUBLIC_DEFAULT_SECRET } from './jwt-secret.js';

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
const file = () => { dir = mkdtempSync(path.join(tmpdir(), 'jwt-')); return path.join(dir, 'data', 'jwt-secret'); };

describe('loadJwtSecret', () => {
  it('makes a random secret on first start, keeps it in the data folder (owner only) and reuses it', () => {
    const f = file();
    const first = loadJwtSecret(undefined, f);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(f, 'utf8').trim()).toBe(first);
    if (process.platform !== 'win32') expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(loadJwtSecret(undefined, f)).toBe(first);
  });
  it('never uses the public default secret of the code and .env.example, even when set', () => {
    const f = file();
    const s = loadJwtSecret(PUBLIC_DEFAULT_SECRET, f);
    expect(s).not.toBe(PUBLIC_DEFAULT_SECRET);
    expect(s).toMatch(/^[0-9a-f]{64}$/);
  });
  it('uses JWT_SECRET when the user set his own, and writes no file then', () => {
    const f = file();
    expect(loadJwtSecret('my own long secret', f)).toBe('my own long secret');
    expect(existsSync(f)).toBe(false);
  });
  it('replaces a kept secret that is empty or too short', () => {
    const f = file();
    loadJwtSecret(undefined, f);
    writeFileSync(f, 'abc\n');
    expect(loadJwtSecret(undefined, f)).toMatch(/^[0-9a-f]{64}$/);
  });
});
