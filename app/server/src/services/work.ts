// services/work.ts
//
// Who is working in the Studio, and who holds the graphics card. One place for everybody: each feature had its own way (the stems
// counted themselves, the AI cover too, Whisper told nobody), so a song could start beside Whisper, and the Studio could stop in
// the middle of a merge because nothing said it was working.
//
// The rules of the card:
//   - a song waits for whoever holds it (stems, Whisper, AI cover), see the queue in acestep.ts;
//   - stems and Whisper go to the processor when it is taken (`isCardTaken`);
//   - the AI cover, which only works on the card, waits for the songs;
//   - a training or a benchmark has it alone: the others are refused (middleware/training-busy.ts), and a training starts only
//     when no song is waiting or being made.

export type WorkName = 'song' | 'stems' | 'whisper' | 'cover' | 'engine' | 'tool' | 'training' | 'benchmark';

export interface WorkOptions {
  /** It uses the card (until `leaveCard`). */
  card?: boolean;
  /** Ends it at once: the Studio stops. */
  stop?: () => void;
}

export interface Held { end(): void; leaveCard(): void }

export class Work {
  private readonly running = new Set<{ name: WorkName; card: boolean; stop?: () => void }>();
  private readonly watched = new Map<WorkName, () => boolean>();

  constructor(private readonly checkMs = 200) {}

  begin(name: WorkName, options: WorkOptions = {}): Held {
    const entry = { name, card: options.card ?? false, stop: options.stop };
    this.running.add(entry);
    return { end: () => { this.running.delete(entry); }, leaveCard: () => { entry.card = false; } };
  }

  /** For a work that already knows whether it runs (a training, a benchmark). */
  watch(name: WorkName, isRunning: () => boolean): void {
    this.watched.set(name, isRunning);
  }

  has(name: WorkName): boolean {
    return [...this.running].some((w) => w.name === name) || (this.watched.get(name)?.() ?? false);
  }

  busy(): boolean {
    return this.running.size > 0 || [...this.watched.values()].some((isRunning) => isRunning());
  }

  /** Something other than the engine holds the card: a song must wait. */
  isCardHeld(): boolean {
    return [...this.running].some((w) => w.card);
  }

  /** The names of those that hold it, for the log. */
  cardHolders(): WorkName[] {
    return [...new Set([...this.running].filter((w) => w.card).map((w) => w.name))];
  }

  /** The card is for somebody who comes first: a side job goes to the processor. */
  isCardTaken(): boolean {
    return this.isCardReserved() || this.has('cover');
  }

  /** A song, a training or a benchmark has it or is about to: an AI cover waits. */
  isCardReserved(): boolean {
    return this.has('song') || this.has('training') || this.has('benchmark');
  }

  /** True as soon as `isMet`, false after `maxMs` or when `signal` says nobody waits any more. */
  async until(isMet: () => boolean, maxMs: number, signal?: AbortSignal): Promise<boolean> {
    const deadline = Date.now() + maxMs;
    while (!isMet()) {
      if (signal?.aborted || Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, this.checkMs));
    }
    return true;
  }

  stopAll(): void {
    for (const w of this.running) {
      try { w.stop?.(); } catch { /* already over */ }
    }
  }
}

export const work = new Work();
