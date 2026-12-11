// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { hardwareMode, isCpuMode, isStreamMode, coversBlockedBySmallCard, loraNeedsStreamMode, xlLoraRefusalMessage, XL_LORA_NEEDS_STREAM_MESSAGE } from './hardware-mode.js';

describe('hardware mode', () => {
  let dir: string;
  const saved = { ...process.env };
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'hw-mode-'));
    delete process.env.HW_MODE;
    delete process.env.HW_VRAM_TORCH_MIB;
    delete process.env.HW_VRAM_MIB;
    delete process.env.STUDIO_COVERS_ON_STREAM;
    process.env.HARDWARE_PROFILE_PATH = path.join(dir, 'hardware_profile.env');
  });
  afterEach(() => {
    process.env = { ...saved };
    rmSync(dir, { recursive: true, force: true });
  });

  const profile = (mode: string) => writeFileSync(path.join(dir, 'hardware_profile.env'), `HW_GPU_NAME="x"\nHW_MODE="${mode}"\n`);

  it('reads the mode from hardware_profile.env', () => {
    profile('stream');
    expect(hardwareMode()).toBe('stream');
    expect(isStreamMode()).toBe(true);
    expect(isCpuMode()).toBe(false);
    profile('cpu');
    expect(isCpuMode()).toBe(true);
    expect(isStreamMode()).toBe(false);
    profile('gpu');
    expect(hardwareMode()).toBe('gpu');
  });

  it('lets HW_MODE in the environment win over the file', () => {
    profile('gpu');
    process.env.HW_MODE = 'stream';
    expect(isStreamMode()).toBe(true);
    process.env.HW_MODE = 'bogus';
    expect(hardwareMode()).toBeUndefined();
  });

  it('has no mode without a profile', () => {
    expect(hardwareMode()).toBeUndefined();
    expect(isStreamMode()).toBe(false);
  });

  describe('AI covers in stream mode', () => {
    const withCard = (mode: string, torchMib?: number) =>
      writeFileSync(path.join(dir, 'hardware_profile.env'), `HW_MODE="${mode}"\n${torchMib ? `HW_VRAM_TORCH_MIB="${torchMib}"\n` : ''}`);

    it('are never blocked outside stream mode', () => {
      withCard('gpu', 2048);
      expect(coversBlockedBySmallCard()).toBe(false);
    });
    it('are blocked on a 2 GB card in stream mode', () => {
      withCard('stream', 1900);
      expect(coversBlockedBySmallCard()).toBe(true);
    });
    it('work on an 8 GB card in stream mode', () => {
      withCard('stream', 7800);
      expect(coversBlockedBySmallCard()).toBe(false);
    });
    it('are blocked just under 6 GiB and allowed at 6 GiB', () => {
      withCard('stream', 6000);
      expect(coversBlockedBySmallCard()).toBe(true);
      withCard('stream', 6144);
      expect(coversBlockedBySmallCard()).toBe(false);
    });
    it('are blocked when the card size is unknown', () => {
      withCard('stream');
      expect(coversBlockedBySmallCard()).toBe(true);
    });
    it('follow the card size given in the environment before the file', () => {
      withCard('stream', 1900);
      process.env.HW_VRAM_TORCH_MIB = '7800';
      expect(coversBlockedBySmallCard()).toBe(false);
    });
    it('can be forced with STUDIO_COVERS_ON_STREAM', () => {
      withCard('stream', 1900);
      process.env.STUDIO_COVERS_ON_STREAM = 'on';
      expect(coversBlockedBySmallCard()).toBe(false);
      withCard('stream', 7800);
      process.env.STUDIO_COVERS_ON_STREAM = 'off';
      expect(coversBlockedBySmallCard()).toBe(true);
    });
  });

  describe('LoRA on an XL model', () => {
    const XL = 'acestep-v15-xl-turbo-bf16';
    it('needs flux mode in normal mode on an 8 GB card', () => {
      profile('gpu');
      process.env.HW_VRAM_TORCH_MIB = '7790';
      expect(loraNeedsStreamMode(XL)).toBe(true);
    });
    it('is allowed in flux mode, on the processor, on a larger card, with a non-XL model, or when the card size is unknown', () => {
      process.env.HW_VRAM_TORCH_MIB = '7790';
      profile('stream');
      expect(loraNeedsStreamMode(XL)).toBe(false);
      profile('cpu');
      expect(loraNeedsStreamMode(XL)).toBe(false);
      profile('gpu');
      expect(loraNeedsStreamMode('acestep-v15-turbo')).toBe(false);
      expect(loraNeedsStreamMode(undefined)).toBe(false);
      process.env.HW_VRAM_TORCH_MIB = '24000';
      expect(loraNeedsStreamMode(XL)).toBe(false);
      delete process.env.HW_VRAM_TORCH_MIB;
      expect(loraNeedsStreamMode(XL)).toBe(false);
    });
    it('on an AMD or Intel card: still refused, but the message does not point to the NVIDIA-only flux mode', () => {
      for (const backend of ['rocm', 'xpu']) {
        writeFileSync(path.join(dir, 'hardware_profile.env'), `HW_GPU_NAME="x"\nHW_GPU_BACKEND="${backend}"\nHW_MODE="gpu"\nHW_VRAM_TORCH_MIB="8176"\n`);
        expect(loraNeedsStreamMode(XL)).toBe(true);
        expect(xlLoraRefusalMessage()).not.toMatch(/flux/i);
        expect(xlLoraRefusalMessage()).toMatch(/non-XL model/);
      }
      writeFileSync(path.join(dir, 'hardware_profile.env'), 'HW_GPU_NAME="x"\nHW_GPU_BACKEND="cuda"\nHW_MODE="gpu"\nHW_VRAM_TORCH_MIB="7791"\n');
      expect(loraNeedsStreamMode(XL)).toBe(true);
      expect(xlLoraRefusalMessage()).toBe(XL_LORA_NEEDS_STREAM_MESSAGE);
    });
  });
});
