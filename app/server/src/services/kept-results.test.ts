// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KeptResults, keyOf } from './kept-results.js';

let root = '';
let kept: KeptResults;
beforeEach(() => { root = mkdtempSync(path.join(os.tmpdir(), 'kept-')); kept = new KeptResults(path.join(root, 'kept'), () => 1000); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const made = (name: string, size = 10) => { const file = path.join(root, name); writeFileSync(file, 'x'.repeat(size)); return file; };
/** Last used `minutes` ago. */
const age = (key: string, minutes: number) => { const t = Date.now() / 1000 - minutes * 60; utimesSync(path.join(root, 'kept', key), t, t); };

describe('results kept with the audio they come from', () => {
  it('the key says the audio and what was made of it', () => {
    const audio = Buffer.from('song');
    expect(keyOf(audio, 'stems', '4')).toBe(keyOf(Buffer.from('song'), 'stems', '4'));
    expect(keyOf(audio, 'stems', '4')).not.toBe(keyOf(audio, 'stems', '6'));
    expect(keyOf(audio, 'stems', '4')).not.toBe(keyOf(Buffer.from('other'), 'stems', '4'));
    expect(keyOf(audio, 'ab', 'c')).not.toBe(keyOf(audio, 'a', 'bc'));
  });

  it('gives back the files and what was noted with them, also after a restart', () => {
    const key = keyOf(Buffer.from('a'), 'stems');
    expect(kept.get(key)).toBeNull();
    kept.keep(key, { 'vocals.wav': made('v') }, { model: 'm' });
    const again = new KeptResults(path.join(root, 'kept'), () => 1000).get(key);
    expect(again?.info).toEqual({ model: 'm' });
    expect(again?.names).toEqual(['vocals.wav']);
    expect(readFileSync(kept.file(key, 'vocals.wav')!, 'utf8')).toBe('x'.repeat(10));
    expect(readdirSync(path.join(root, 'kept'))).toEqual([key]);
  });

  it('never leaves its folder', () => {
    made('secret.wav');
    mkdirSync(path.join(root, 'kept', 'aa'), { recursive: true });
    for (const [key, name] of [['..', 'secret.wav'], ['aa', '../../secret.wav'], ['aa/..', 'x.wav']]) expect(kept.file(key, name)).toBeNull();
  });

  it('beyond its size, lets go of those unused the longest', () => {
    let max = 1e9;
    kept = new KeptResults(path.join(root, 'kept'), () => max);
    const keys = ['1', '2', '3'].map((n) => keyOf(Buffer.from(n)));
    keys.forEach((key, i) => { kept.keep(key, { 'a.wav': made(`f${i}`, 400) }, {}); age(key, 300 - i * 60); });
    max = 1000;
    kept.get(keys[0]); // used again: now the most recent
    kept.keep(keyOf(Buffer.from('4')), { 'a.wav': made('f4', 100) }, {});
    expect(keys.map((key) => existsSync(path.join(root, 'kept', key)))).toEqual([true, false, true]);
  });

  it('leaves what was used in the last half hour, whatever its size: a page may still be reading it', () => {
    const key = keyOf(Buffer.from('big'));
    kept.keep(key, { 'a.wav': made('big', 5000) }, {});
    expect(kept.get(key)).not.toBeNull();
    age(key, 31);
    kept.tidy();
    expect(kept.get(key)).toBeNull();
  });

  it('clears what was cut before its end, and the folders of the earlier version', () => {
    const dir = path.join(root, 'kept', 'bdbbb3ab-8e42-477a-80cb-504860aeb749');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'vocals.wav'), 'x');
    kept.tidy();
    expect(existsSync(dir)).toBe(true);
    age('bdbbb3ab-8e42-477a-80cb-504860aeb749', 31);
    kept.tidy();
    expect(existsSync(dir)).toBe(false);
  });
});
