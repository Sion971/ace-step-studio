// @vitest-environment node
// With the songs in another folder (AUDIO_DIR), the video was made without its sound. A real ffmpeg, when there is one.
import { afterAll, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'video-audio-'));
process.env.AUDIO_DIR = path.join(dir, 'my songs');
afterAll(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });
let hasFfmpeg = false;
try { execSync('ffmpeg -version', { stdio: 'ignore' }); hasFfmpeg = true; } catch { /* no ffmpeg here */ }

it.skipIf(!hasFfmpeg)('the video has the sound of a song kept in AUDIO_DIR', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  mkdirSync(path.join(dir, 'my songs', 'u1'), { recursive: true });
  execSync(`ffmpeg -loglevel error -f lavfi -i "sine=f=220:d=2" -y "${path.join(dir, 'my songs', 'u1', 'a b.wav')}"`);
  const still = 'data:image/png;base64,' + execSync('ffmpeg -loglevel error -f lavfi -i color=c=purple:s=320x320 -frames:v 1 -f image2pipe -vcodec png -').toString('base64');
  const app = express();
  app.use(express.json({ limit: '5mb' }), (await import('./render-video.js')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/simple`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ still, audioUrl: '/audio/u1/a%20b.wav?v=1', width: 320, height: 320, duration: 2, fps: 10, normalize: false }),
    });
    expect(res.status).toBe(200);
    writeFileSync(path.join(dir, 'out.mp4'), Buffer.from(await res.arrayBuffer()));
    expect(execSync(`ffprobe -v error -show_entries stream=codec_type -of csv=p=0 "${path.join(dir, 'out.mp4')}"`).toString()).toContain('audio');
  } finally {
    server.close();
  }
}, 60_000);
