// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { Work } from './work.js';

describe('Work: who is working, and who holds the card', () => {
  it('knows each piece of work from its start to its end, an end told twice counts once', () => {
    const work = new Work();
    expect(work.busy()).toBe(false);
    const a = work.begin('stems', { card: true });
    const b = work.begin('stems');
    expect(work.has('stems')).toBe(true);
    a.end(); a.end();
    expect(work.has('stems')).toBe(true);
    b.end();
    expect(work.busy()).toBe(false);
  });

  it('a work that goes to the processor leaves the card and is still working', () => {
    const work = new Work();
    const whisper = work.begin('whisper', { card: true });
    expect(work.isCardHeld()).toBe(true);
    whisper.leaveCard();
    expect(work.isCardHeld()).toBe(false);
    expect(work.busy()).toBe(true);
  });

  it('waits for the card, and gives up after a while', async () => {
    const work = new Work(5);
    const stems = work.begin('stems', { card: true });
    expect(await work.until(() => !work.isCardHeld(), 20)).toBe(false);
    setTimeout(stems.end, 15);
    expect(await work.until(() => !work.isCardHeld(), 5000)).toBe(true);
  });

  it('stops waiting when nobody wants the answer any more', async () => {
    const work = new Work(5);
    work.begin('song');
    const gone = new AbortController();
    setTimeout(() => gone.abort(), 15);
    expect(await work.until(() => !work.has('song'), 5000, gone.signal)).toBe(false);
  });

  it('a side job leaves the card to a song, a training, a benchmark or a cover, not to another side job', () => {
    for (const name of ['song', 'cover'] as const) {
      const work = new Work();
      work.begin(name, { card: name === 'cover' });
      expect(work.isCardTaken()).toBe(true);
    }
    const work = new Work();
    work.begin('stems', { card: true });
    expect(work.isCardTaken()).toBe(false);
    let isTraining = true;
    work.watch('training', () => isTraining);
    expect(work.isCardTaken()).toBe(true);
    expect(work.busy()).toBe(true);
    isTraining = false;
    expect(work.isCardTaken()).toBe(false);
  });

  it('stops what runs when the Studio stops', () => {
    const work = new Work();
    const stop = vi.fn();
    work.begin('tool', { stop });
    work.begin('tool', { stop: vi.fn() }).end();
    work.stopAll();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
