// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transcribeWordsWithWhisper } from './whisper.js';
import { work } from './work.js';

// A stand-in for the whisper command: it notes how it was called, and has no room on the card.
const JSON_OUT = '{"language":"fr","segments":[{"words":[{"word":" route","start":1,"end":2}]}]}';
const OOM = 'torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 20.00 MiB.';

describe.skipIf(process.platform === 'win32')('Whisper on a card without enough memory', () => {
  let dir = '';
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });
  const whisper = (onCard: string, onProcessor: string) => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'whisper-oom-'));
    const file = path.join(dir, 'whisper');
    writeFileSync(file, `#!/bin/sh
echo "$*" >> '${dir}/calls'
while [ $# -gt 0 ]; do [ "$1" = --output_dir ] && out="$2"; [ "$1" = --device ] && device="$2"; shift; done
if [ "$device" = cpu ]; then ${onProcessor}; else ${onCard}; fi
`);
    chmodSync(file, 0o755);
    vi.stubEnv('WHISPER_CMD', file);
    vi.stubEnv('WHISPER_PATH', file);
  };
  const calls = () => readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n');
  const heard = `echo '${JSON_OUT}' > "$out/input.json"`;
  const run = () => transcribeWordsWithWhisper(Buffer.from('x'), 'a.mp3', 'fr');

  it('goes again on the processor when the model does not fit', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    whisper(`echo '${OOM}' >&2; exit 1`, heard);
    expect((await run())?.words).toHaveLength(1);
    expect(calls()).toHaveLength(2);
    expect(calls()[1]).toContain('--language fr --device cpu');
    expect(log.mock.calls.flat().join()).toMatch(/memory.*processor/);
  });

  it('also when the memory runs out during the song: Whisper then skips the file and ends as if all went well', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    whisper(`echo '${OOM}' >&2; echo 'Skipping input.mp3 due to OutOfMemoryError'`, heard);
    expect((await run())?.words).toHaveLength(1);
  });

  it('goes to the processor at once when a song has the card, and says it works without holding it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    whisper(`echo '${OOM}' >&2; exit 1`, `sleep 0.2; ${heard}`);
    const song = work.begin('song');
    const answer = run();
    await vi.waitFor(() => expect(work.has('whisper')).toBe(true));
    expect(work.isCardHeld()).toBe(false);
    expect((await answer)?.words).toHaveLength(1);
    song.end();
    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toContain('--device cpu');
    expect(log.mock.calls.flat().join()).toMatch(/card is taken/);
    expect(work.busy()).toBe(false);
  });

  it('holds the card while it uses it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    whisper(`sleep 0.2; ${heard}`, heard);
    const answer = run();
    await vi.waitFor(() => expect(work.cardHolders()).toEqual(['whisper']));
    await answer;
    expect(log.mock.calls.flat().join()).toMatch(/\[Whisper\] done in 0\.\d s, small model, on the card/);
    expect(work.busy()).toBe(false);
  });

  it('says that the model is being fetched as it happens, not the rest of what Whisper writes', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    whisper(`echo '[Whisper] the model is not here yet: fetching small.pt' >&2; echo '100%|####' >&2; sleep 0.3; ${heard}`, heard);
    const answer = run();
    await vi.waitFor(() => expect(log.mock.calls.flat().join()).toContain('fetching small.pt'));
    expect(work.has('whisper')).toBe(true);
    await answer;
    expect(log.mock.calls.flat().join()).not.toContain('100%');
  });

  it('tries the processor once only', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    whisper(`echo '${OOM}' >&2; exit 1`, `echo '${OOM}' >&2; exit 1`);
    expect(await run()).toBeNull();
    expect(calls()).toHaveLength(2);
  });

  it('does not go again for another failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    whisper(`echo 'bad file' >&2; exit 1`, heard);
    expect(await run()).toBeNull();
    expect(calls()).toHaveLength(1);
  });
});
