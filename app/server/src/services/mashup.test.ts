// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bTimingFilters, buildMashupArgs, makeMashup, mashupProblems, MASHUP_STEMS, type MashupB } from './mashup.js';
import { runFfmpegChecked } from './audio-transcode.js';

const B: MashupB = { stems: ['other'], tempoRatio: 1, semitones: 0, offset: 0, volume: 1 };

describe('mashup request', () => {
  it('needs parts from both songs and sane settings', () => {
    expect(mashupProblems({ aStems: ['drums'], b: B })).toEqual([]);
    expect(mashupProblems({ aStems: [], b: B })[0]).toContain('song A');
    expect(mashupProblems({ aStems: ['drums'], b: { ...B, stems: ['guitar' as any] } })[0]).toContain('song B');
    expect(mashupProblems({ aStems: ['drums'], b: { ...B, tempoRatio: 3 } })[0]).toContain('tempo');
    expect(mashupProblems({ aStems: ['drums'], b: { ...B, semitones: 1.5 } })[0]).toContain('semitones');
    expect(mashupProblems({ aStems: ['drums'], b: { ...B, volume: -1 } })[0]).toContain('volume');
  });
});

describe('B timing', () => {
  it('changes nothing when B already fits', () => {
    expect(bTimingFilters(1, 0)).toEqual([]);
  });
  it('speeds B up to A without touching its pitch', () => {
    expect(bTimingFilters(120 / 92, 0)).toEqual(['atempo=1.304348']);
  });
  it('moves the key by resampling and keeps the tempo asked', () => {
    // -3 semitones: resampled to 0.8409x speed and pitch, then atempo brings the speed back to 1
    expect(bTimingFilters(1, -3)).toEqual(['asetrate=37084', 'aresample=44100', 'atempo=1.189207']);
  });
});

describe('mix arguments', () => {
  it('mixes the parts of each song, places B, and keeps A as the length', () => {
    const args = buildMashupArgs(['a-drums.wav', 'a-bass.wav'], ['b-other.wav'], { ...B, offset: 8, volume: 0.7 }, 'out.flac');
    expect(args.filter((a) => a === '-i')).toHaveLength(3);
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('[a0][a1]amix=inputs=2:normalize=0:duration=longest[a]');
    expect(graph).toContain('[b0]anull[b]');
    expect(graph).toContain('[b]adelay=8000:all=1,volume=0.700[bt]');
    expect(graph).toContain('[a][bt]amix=inputs=2:normalize=0:duration=first');
    expect(args.at(-1)).toBe('out.flac');
  });
  it('skips the beginning of B for a negative start', () => {
    const graph = buildMashupArgs(['a.wav'], ['b.wav'], { ...B, offset: -4.5 }, 'o.flac').join(' ');
    expect(graph).toContain('atrim=start=4.500,asetpts=PTS-STARTPTS');
  });
});

// With the real ffmpeg: A's parts are 3 s tones, B's are 5 s tones. The mix lasts as long as A.
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
describe.skipIf(!hasFfmpeg)('mashup with ffmpeg', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mashup-test-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const tone = (name: string, freq: number, seconds: number) => {
    const file = path.join(dir, name);
    execFileSync('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${seconds}:sample_rate=44100`, '-ac', '2', file]);
    return file;
  };
  const parts = (song: string, seconds: number) =>
    Object.fromEntries(MASHUP_STEMS.map((s, i) => [s, tone(`${song}-${s}.wav`, 220 * (i + 1), seconds)])) as Record<(typeof MASHUP_STEMS)[number], string>;
  const a = parts('a', 3);
  const b = parts('b', 5);
  writeFileSync(path.join(dir, 'a.mp3'), 'x');
  writeFileSync(path.join(dir, 'b.mp3'), 'x');
  const seconds = (file: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());

  it('makes a FLAC as long as A, with B moved, transposed and started later', async () => {
    const separated: string[] = [];
    const data = await makeMashup(path.join(dir, 'a.mp3'), path.join(dir, 'b.mp3'),
      { aStems: ['drums', 'bass'], b: { stems: ['other'], tempoRatio: 1.25, semitones: -3, offset: 1, volume: 0.8 } },
      { separate: async (f) => { separated.push(path.basename(f)); return f.endsWith('a.mp3') ? a : b; }, ffmpeg: runFfmpegChecked });
    expect(separated).toEqual(['a.mp3', 'b.mp3']);
    expect(data.subarray(0, 4).toString()).toBe('fLaC');
    const out = path.join(dir, 'out.flac');
    writeFileSync(out, data);
    expect(seconds(out)).toBeCloseTo(3, 1);
  });
});
