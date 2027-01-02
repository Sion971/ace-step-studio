// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getAudioDuration, holdsAudio, type DurationProbes, exactSeconds } from './audio-duration.js';
import { shouldMix } from './track-mix.js';

const refuses = async (): Promise<never> => {
  throw new Error('Command failed: ffprobe');
};

function probes(over: Partial<DurationProbes>): DurationProbes {
  return { ffprobe: refuses, python: refuses, ...over };
}

describe('getAudioDuration', () => {
  it('uses ffprobe when it answers, rounded to whole seconds', async () => {
    expect(await getAudioDuration('a.mp3', probes({ ffprobe: async () => '173.6\n' }))).toBe(174);
  });

  it('does not call Python when ffprobe answered', async () => {
    let pythonCalls = 0;
    await getAudioDuration('a.mp3', probes({ ffprobe: async () => '10', python: () => { pythonCalls++; return Promise.resolve('99'); } }));
    expect(pythonCalls).toBe(0);
  });

  it('falls back to Python when ffprobe cannot be run (blocked by Windows)', async () => {
    expect(await getAudioDuration('a.mp3', probes({ python: async () => '200.04\n' }))).toBe(200);
  });

  it('falls back to Python when ffprobe prints something that is not a length', async () => {
    expect(await getAudioDuration('a.mp3', probes({ ffprobe: async () => 'N/A\n', python: async () => '30.2' }))).toBe(30);
  });

  it('answers 0 when nothing can read the file', async () => {
    expect(await getAudioDuration('a.mp3', probes({}))).toBe(0);
  });

  it('answers 0 when both print garbage, and never a negative or NaN length', async () => {
    expect(await getAudioDuration('a.mp3', probes({ ffprobe: async () => '-3', python: async () => 'nan' }))).toBe(0);
  });

  it('the server goes on answering meanwhile: the real probes do not block it', async () => {
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 1);
    // Nothing to read there: ffprobe, then Python, are really started.
    expect(await getAudioDuration('/no/such/file.mp3')).toBe(0);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(0);
  });
});

describe('holdsAudio', () => {
  const fails = (code: unknown) => async () => { throw Object.assign(new Error('x'), { code }); };
  it('knows a file without a sound, and does not judge when ffprobe cannot be run', async () => {
    expect(await holdsAudio('/x', async () => 'audio\n')).toBe(true);
    expect(await holdsAudio('/x', async () => '\n')).toBe(false); // a picture
    expect(await holdsAudio('/x', fails(1))).toBe(false); // a text
    expect(await holdsAudio('/x', fails('ENOENT'))).toBeNull();
    expect(await holdsAudio('/x', fails(null))).toBeNull(); // too long
  });
});

it('exactSeconds gives the length as it is: a Lego region up to the end of a song of 200.6 s was short of its 201', async () => {
  const probes = { ffprobe: async () => '200.6\n', python: async () => '1' };
  expect(await exactSeconds('a.mp3', probes)).toBe(200.6);
  expect(shouldMix({ taskType: 'lego', mixWithSource: true, repaintingStart: 0, repaintingEnd: 200.6 }, await exactSeconds('a.mp3', probes))).toBe(true);
  const down = async () => { throw new Error('no'); };
  expect(await exactSeconds('a.mp3', { ffprobe: down, python: down })).toBe(0);
});
