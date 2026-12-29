// services/tool-runs.ts
//
// A long tool of the Tools tab (bf16, merge, LoRA bake): a Python script that writes one JSON event per line. One at a time for each
// tool. The page may be left and come back: the run and its log stay here.
import { spawn, type ChildProcess } from 'node:child_process';
import { work } from './work.js';

export type ToolEvent = Record<string, unknown>;

const MAX_EVENTS = 200;

interface Run {
  child: ChildProcess;
  /** Without the progress of the tensors, of which only the last counts. */
  events: ToolEvent[];
  lastEvent?: ToolEvent;
  done: boolean;
  cancelled: boolean;
  error: string | null;
  startedAt: number;
  endedAt?: number;
  /** Settles when the program is really over, some time after a stop. */
  gone: Promise<void>;
}

export class ToolRun {
  private run: Run | null = null;

  constructor(private readonly label: string) {}

  start(command: string, args: string[], cwd?: string): void {
    if (this.run && !this.run.done) throw new Error(`${this.label} is already running`);
    const child = spawn(command, args, { cwd, env: { ...process.env } });
    // Held here, not read from `this.run`: a stopped tool may end after the next one has started.
    const run: Run = { child, events: [], done: false, cancelled: false, error: null, startedAt: Date.now(),
      gone: new Promise((resolve) => { child.once('close', () => resolve()).once('error', () => resolve()); }) };
    this.run = run;
    // The Studio does not stop with its page meanwhile, and stops the tool when it does stop.
    const held = work.begin('tool', { stop: () => child.kill() });

    const end = (error: string | null) => {
      held.end();
      if (run.done) return;
      run.done = true;
      run.error = error;
      run.endedAt = Date.now();
    };
    let rest = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) this.read(run, line);
    });
    child.stderr.setEncoding('utf8').on('data', (text: string) => console.error(`[${this.label}] ${text.trimEnd()}`));
    child.on('close', (code) => {
      this.read(run, rest);
      const said = run.lastEvent?.event === 'error' ? run.lastEvent.message : undefined;
      end(code === 0 ? null : typeof said === 'string' && said ? said : `Process exited with code ${code}`);
    });
    child.on('error', (error) => end(error.message));
  }

  private read(run: Run, line: string): void {
    if (!line.trim()) return;
    try {
      const event = JSON.parse(line) as ToolEvent;
      run.lastEvent = event;
      if (event.event !== 'tensor_progress') run.events = [...run.events, event].slice(-MAX_EVENTS);
    } catch { /* a library that prints: not an event */ }
  }

  status() {
    const run = this.run;
    if (!run) return { status: 'idle' as const };
    return {
      status: !run.done ? 'running' as const : run.error ? 'error' as const : 'done' as const,
      error: run.error,
      cancelled: run.cancelled,
      events: run.events,
      lastEvent: run.lastEvent,
      elapsed: (run.endedAt ?? Date.now()) - run.startedAt,
    };
  }

  /** Once the last run, stopped or not, is really over. */
  async gone(): Promise<void> { await this.run?.gone; }

  stop(): void {
    const run = this.run;
    if (!run || run.done) return;
    run.child.kill('SIGTERM');
    run.done = true;
    run.cancelled = true;
    run.error = 'Cancelled by user';
    run.endedAt = Date.now();
  }

  /** Forgets a run that is over. */
  reset(): void {
    if (this.run?.done) this.run = null;
  }
}
