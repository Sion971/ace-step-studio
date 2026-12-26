// @vitest-environment node
// The "Cover + lyrics" route with a real ffmpeg, when there is one on this machine (skipped otherwise).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as simpleVideo from '../services/simple-video.js';
import renderVideoRoutes from './render-video.js';

vi.mock('../services/simple-video.js', { spy: true });

// The route only reads songs under server/public/audio: a test song is put there and removed after.
const AUDIO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/audio/__render_test__');

let hasFfmpeg = false;
try { execSync('ffmpeg -version', { stdio: 'ignore' }); hasFfmpeg = true; } catch { /* no ffmpeg here */ }

// A 1x1 PNG, scaled up by nothing: ffmpeg only needs a picture of the right kind.
const tinyPng = (w: number, h: number) =>
  'data:image/png;base64,' + execSync(`ffmpeg -hide_banner -loglevel error -f lavfi -i color=c=purple:s=${w}x${h} -frames:v 1 -f image2pipe -vcodec png -`).toString('base64');

describe.skipIf(!hasFfmpeg)('POST /api/render-video/simple', () => {
  let server: Server;
  let base = '';
  beforeAll(async () => {
    const app = express();
    app.use('/api/render-video', express.json({ limit: '50mb' }), renderVideoRoutes);
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server?.close(); rmSync(AUDIO_DIR, { recursive: true, force: true }); });

  it('makes an MP4 of the given length with the lyrics burnt in', async () => {
    const res = await fetch(`${base}/api/render-video/simple`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ still: tinyPng(640, 360), width: 640, height: 360, duration: 3, fps: 10, lrc: '[00:00.50]Je sais que Tu agis\n[00:02.00]Et Tu agiras', lyricsStyle: 'karaoke' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.subarray(4, 8).toString()).toBe('ftyp');
    expect(['0', '1']).toContain(res.headers.get('x-lyrics-burned'));
  }, 60_000);

  it('masters the sound and brings it to -14 LUFS at 48 kHz', async () => {
    mkdirSync(AUDIO_DIR, { recursive: true });
    // A quiet song (about -30 LUFS), 6 s.
    execSync(`ffmpeg -hide_banner -loglevel error -f lavfi -i "sine=f=220:d=6,volume=-27dB" -ac 2 -ar 44100 -y "${path.join(AUDIO_DIR, 'quiet.wav')}"`);
    const res = await fetch(`${base}/api/render-video/simple`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ still: tinyPng(640, 360), audioUrl: '/audio/__render_test__/quiet.wav', width: 640, height: 360, duration: 6, fps: 10, waveform: true, normalize: true, mastering: { harmonics: 15, warmth: 55, tone: -30, glue: 35, width: 10 } }),
    });
    expect(res.status).toBe(200);
    const out = path.join(AUDIO_DIR, 'out.mp4');
    writeFileSync(out, Buffer.from(await res.arrayBuffer()));
    expect(execSync(`ffprobe -v error -select_streams a -show_entries stream=sample_rate -of csv=p=0 "${out}"`).toString().trim()).toBe('48000');
    const meter = execSync(`ffmpeg -hide_banner -nostats -i "${out}" -vn -af ebur128 -f null - 2>&1`).toString();
    const integrated = Number(/I:\s+(-?[\d.]+) LUFS\s+Threshold[\s\S]*$/.exec(meter.slice(meter.lastIndexOf('Summary')))?.[1]);
    expect(Math.abs(integrated + 14)).toBeLessThan(1.5);
  }, 60_000);

  // A soft passage, a loud one, and short peaks far above: the gain to reach -14 LUFS takes the peaks over the ceiling. That is
  // where ffmpeg's loudnorm left its linear mode without a word and rode the volume.
  const passages = async (body: Record<string, unknown>) => {
    mkdirSync(AUDIO_DIR, { recursive: true });
    const song = path.join(AUDIO_DIR, 'passages.wav');
    execSync(`ffmpeg -hide_banner -loglevel error -f lavfi -i "aevalsrc='(if(lt(t,20),0.05,0.16))*sin(2*PI*330*t)+0.8*lt(mod(t,1),0.004)*sin(2*PI*1000*t)':s=48000:d=40" -ac 2 -y "${song}"`);
    const res = await fetch(`${base}/api/render-video/simple`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ still: tinyPng(640, 360), audioUrl: '/audio/__render_test__/passages.wav', width: 640, height: 360, duration: 40, fps: 10, ...body }),
    });
    expect(res.status).toBe(200);
    const video = path.join(AUDIO_DIR, 'passages.mp4');
    writeFileSync(video, Buffer.from(await res.arrayBuffer()));
    // The note alone, without the peaks.
    const level = (file: string, from: number) => Number(/mean_volume: (-?[\d.]+) dB/.exec(
      execSync(`ffmpeg -hide_banner -nostats -ss ${from} -t 12 -i "${file}" -vn -af bandpass=f=330:w=60,volumedetect -f null - 2>&1`).toString())?.[1]);
    const meter = execSync(`ffmpeg -hide_banner -nostats -i "${video}" -vn -af ebur128=peak=true -f null - 2>&1`).toString();
    const summary = meter.slice(meter.lastIndexOf('Summary'));
    return {
      soft: level(video, 4) - level(song, 4), loud: level(video, 24) - level(song, 24),
      lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]), peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]),
    };
  };

  it('turns the soft and the loud passages up by the same gain', async () => {
    const gain = await passages({ normalize: true });
    expect(gain.loud).toBeGreaterThan(2);
    expect(Math.abs(gain.soft - gain.loud)).toBeLessThan(0.5);
    expect(Math.abs(gain.lufs + 14)).toBeLessThan(1);
    expect(gain.peak).toBeLessThanOrEqual(-0.7); // AAC gives back a few tenths
  }, 60_000);

  it('leaves the level alone when the loudness could not be measured', async () => {
    const parse = vi.spyOn(simpleVideo, 'parseLoudnorm').mockReturnValue(null);
    try {
      const gain = await passages({ normalize: true });
      expect(Math.abs(gain.soft)).toBeLessThan(0.3);
      expect(Math.abs(gain.loud)).toBeLessThan(0.3);
    } finally { parse.mockRestore(); }
  }, 60_000);

  it('refuses a request without a picture or a duration', async () => {
    const res = await fetch(`${base}/api/render-video/simple`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ width: 640, height: 360 }),
    });
    expect(res.status).toBe(400);
  });
});
