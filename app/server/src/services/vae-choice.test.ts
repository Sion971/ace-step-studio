// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFileSync as readSource } from 'node:fs';
import { initServiceFailed, isVaeVariant, readVaeChoice, saveVaeChoice, withKeptVae } from './vae-choice.js';

describe('the VAE choice kept between two starts', () => {
  const dirs: string[] = [];
  const file = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vae-'));
    dirs.push(dir);
    return path.join(dir, 'data', 'engine-vae.txt');
  };
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('is the official VAE when nothing was kept', () => {
    expect(readVaeChoice(file())).toBe('official');
  });

  it('keeps ScragVAE once saved, in a folder made if needed', () => {
    const f = file();
    saveVaeChoice('scragvae', f);
    expect(readFileSync(f, 'utf8').trim()).toBe('scragvae');
    expect(readVaeChoice(f)).toBe('scragvae');
  });

  it('falls back to the official VAE on anything else in the file', () => {
    const f = file();
    saveVaeChoice('official', f);
    writeFileSync(f, '../../etc/passwd\n');
    expect(readVaeChoice(f)).toBe('official');
  });

  it('knows only the two variants of the engine', () => {
    expect(isVaeVariant('official')).toBe(true);
    expect(isVaeVariant('scragvae')).toBe(true);
    expect(isVaeVariant('dreamvae')).toBe(false);
    expect(isVaeVariant(undefined)).toBe(false);
  });
});

describe('every reload of the engine carries the VAE', () => {
  it('adds the kept VAE to the overrides, unless the caller chose one', () => {
    expect(withKeptVae(new Map([[62, true]]), 'scragvae').get(50)).toBe('scragvae');
    expect(withKeptVae(new Map<number, unknown>([[50, 'official']]), 'scragvae').get(50)).toBe('official');
  });

  it('is what callInitServiceWrapper sends, so the quantization toggle (lora.ts) keeps it too', () => {
    const source = readSource(path.resolve(__dirname, 'gradio-client.ts'), 'utf-8');
    expect(source).toMatch(/const sent = withKeptVae\(overrides\);/);
  });

  it('reads a failed reload in the status the engine returns', () => {
    expect(initServiceFailed("ERROR: Failed to download VAE variant 'scragvae': x")).toBe(true);
    expect(initServiceFailed('Error initializing model: boom')).toBe(true);
    expect(initServiceFailed('✅ Model initialized successfully')).toBe(false);
    expect(initServiceFailed(undefined)).toBe(false);
  });
});
