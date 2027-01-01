import { spawn, ChildProcess, execSync, type SpawnOptions } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';
import { config } from '../config/index.js';
import { DownloadTracker, StdoutRouter, type DownloadEvent, type DownloadSnapshot } from './download-tracker.js';
import { startupLmModel } from './lm-startup.js';
import { launchModels, type LoadedModels } from './loaded-models.js';
import { isCpuMode, isStreamMode } from './hardware-mode.js';
import { ENGINE_KEY } from './engine-door.js';
import { readVaeChoice } from './vae-choice.js';
import { blockedFileHint, findBlockedFile, windowsBlockHint, type BlockedFile } from './windows-block-hint.js';
import { portInUse, portHolderPid, orphanEngineMessage } from './engine-port.js';

export type PipelineState =
  | 'stopped'
  | 'starting'
  | 'loading_model'
  | 'ready'
  | 'error'
  | 'restarting';

interface PipelineStatus {
  state: PipelineState;
  message: string;
  pid: number | null;
  restartCount: number;
  uptime: number | null;
  lastError: string | null;
  /** A native file Windows refuses to load, and the Studio's folder: the page names it with what to do. */
  blocked: (BlockedFile & { folder: string }) | null;
  /** First-launch downloads: what the engine needs, what is done, for how long (see download-tracker.ts). */
  download: DownloadSnapshot;
}

/** Time an engine gets to exit after SIGTERM before SIGKILL, then the longest wait for its exit after SIGKILL. */
const KILL_GRACE_MS = 5000;
const KILL_WAIT_MAX_MS = 2000;

/**
 * ENGINE_PAGE=true: the packages only the engine's Gradio page needs (gradio-page.py puts them in page-packages/) go before
 * those of the engine's environment. The engine started without its page never sees them.
 */
function pagePackagesEnv(): Record<string, string> {
  const packages = path.join(config.pipeline.aceStepDir, '..', 'page-packages');
  if (process.env.ENGINE_PAGE !== 'true' || !existsSync(packages)) return {};
  return { PYTHONPATH: [packages, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) };
}

/** Durations in seconds; songs: how many one run makes at most. "With LM": while a language model is loaded. */
export interface EngineLimits { withLm: number; withoutLm: number; songsWithLm: number; songsWithoutLm: number }
const LIMIT_LINES: [keyof EngineLimits, RegExp][] = [
  ['withLm', /Max Duration \(with LM\):\s*(\d+)s/],
  ['withoutLm', /Max Duration \(without LM\):\s*(\d+)s/],
  ['songsWithLm', /Max Batch Size \(with LM\):\s*(\d+)\D/],
  ['songsWithoutLm', /Max Batch Size \(without LM\):\s*(\d+)\D/],
];

class PipelineManager {
  private process: ChildProcess | null = null;
  private state: PipelineState = 'stopped';
  private message = '';
  private lastError: string | null = null;
  private blocked: PipelineStatus['blocked'] = null;
  private restartCount = 0;
  private startedAt: number | null = null;
  private healthCheckTimer: ReturnType<typeof setInterval> | null = null;
  private isShuttingDown = false;
  private isSwitchingModel = false;
  private isStoppedForTraining = false;
  private readyResolve: (() => void) | null = null;
  private readyReject: ((err: Error) => void) | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  /** The restart planned after a crash: one at most, and none once the engine was started, stopped for a training or closed. */
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private onRestartCallbacks: Array<() => void> = [];
  private tracker = new DownloadTracker();
  private router = new StdoutRouter();
  /** The longest song and the most songs at once the engine accepts, as it prints them at start-up for this GPU (acestep/gpu_config.py). */
  private limits: Partial<EngineLimits> = {};
  private stdoutTail = '';
  /** The end of the last engine asked to stop: a second Ctrl+C waits for it too, or nothing would be left to force it. */
  private ending: Promise<void> = Promise.resolve();

  /** The engine's own limits, or null until it has printed them all. */
  getLimits(): EngineLimits | null {
    return LIMIT_LINES.every(([name]) => this.limits[name] !== undefined) ? { ...this.limits } as EngineLimits : null;
  }

  /** Register a callback that fires after pipeline restarts (model state reset). */
  onRestart(cb: () => void): void {
    this.onRestartCallbacks.push(cb);
  }

  getStatus(): PipelineStatus {
    return {
      state: this.state,
      message: this.message,
      pid: this.process?.pid ?? null,
      restartCount: this.restartCount,
      uptime: this.startedAt ? Date.now() - this.startedAt : null,
      lastError: this.lastError,
      blocked: this.blocked,
      download: this.downloadSnapshot(),
    };
  }

  /**
   * Why no engine is running nor about to: it failed for good (restarts used up, refused by the system, port taken…), or a training has the
   * card. Null: it runs, starts, or is not started by this server.
   */
  stoppedFor(): 'failed' | 'training' | null {
    if (this.isShuttingDown) return null;
    if (this.isStoppedForTraining) return 'training';
    return this.state === 'error' && !this.process && !this.restartTimer ? 'failed' : null;
  }

  /** What the engine needs from the disk, and where its first-launch downloads stand. */
  private downloadSnapshot(): DownloadSnapshot {
    const { aceStepDir, defaultModel } = config.pipeline;
    return this.tracker.snapshot({
      pipelineState: this.state,
      lastError: this.lastError,
      defaultModel,
      initLlm: process.env.INIT_LLM !== 'false',
      lmModel: startupLmModel(),
      checkpointsDir: process.env.ACESTEP_CHECKPOINTS_DIR || path.join(aceStepDir, 'checkpoints'),
      profilePath: process.env.HARDWARE_PROFILE_PATH || path.join(aceStepDir, '..', 'hardware_profile.env'),
    });
  }

  /**
   * Handles a chunk of the engine's standard output: download events go to the tracker, everything else is
   * displayed and parsed exactly as before.
   */
  ingestStdout(chunk: string): void {
    const { passthrough, events } = this.router.push(chunk);
    for (const event of events) this.onDownloadEvent(event);
    if (passthrough) {
      process.stdout.write(`[Engine] ${passthrough}`);
      this.parseStdout(passthrough);
    }
  }

  private onDownloadEvent(event: DownloadEvent): void {
    this.tracker.ingest(event);
    if (event.event === 'start') {
      console.log(`[Download] ${event.component}: started`);
    } else if (event.event === 'end') {
      console.log(
        event.ok
          ? `[Download] ${event.component}: done${event.seconds !== undefined ? ` in ${event.seconds}s` : ''}`
          : `[Download] ${event.component}: FAILED${event.error ? ` — ${event.error}` : ''}`,
      );
    }
  }

  /** Pause health checks during model switch to prevent zombie detection. */
  pauseHealthCheck() { this.isSwitchingModel = true; }
  resumeHealthCheck() { this.isSwitchingModel = false; }

  /** Spawn Python pipeline and wait for readiness. `models`: the launch ones, unless it comes back from a training. */
  async start(models: LoadedModels & { isQuantizationOff?: boolean } = launchModels()): Promise<void> {
    if (this.state === 'ready' || this.state === 'starting' || this.state === 'loading_model') return;
    this.clearRestartTimer();
    this.isStoppedForTraining = false;

    const { pythonPath, aceStepDir, port, startupTimeout } = config.pipeline;

    const missing = !existsSync(pythonPath) ? `Python not found: ${pythonPath}` : !existsSync(aceStepDir) ? `ACE-Step directory not found: ${aceStepDir}` : null;
    if (missing) {
      this.state = 'error';
      this.lastError = this.message = missing;
      throw new Error(missing);
    }

    this.state = 'starting';
    this.message = 'Spawning Python pipeline...';
    this.lastError = null;
    this.blocked = null;

    // An engine left running (the server killed with kill -9, or short of memory: outside Windows the engine leads its
    // own process group and outlives the server) still holds the port: a new engine could only fail on it. Say which
    // process to stop instead (services/engine-port.ts). Checked after 'starting' is set, so two calls cannot both pass.
    if (await portInUse(port)) {
      const msg = orphanEngineMessage(port, await portHolderPid(port));
      this.state = 'error';
      this.lastError = msg;
      this.message = msg;
      throw new Error(msg);
    }
    if (this.isStoppedForTraining || this.isShuttingDown) return; // asked for meanwhile
    this.tracker.reset();
    this.router = new StdoutRouter();

    const initLlm = models.lm !== '';
    // Quantification INT8 auto-activee par ACE-Step-1.5 lui-meme sur les
    // GPU <20 Go — mais incompatible avec le chargement de LoRA
    // (conflit PEFT/TorchAO documente en amont). Aucun moyen d'ajuster
    // ca depuis notre interface une fois le pipeline demarre (processus
    // de longue duree, la quantification est fixee au lancement) — d'ou
    // cette variable d'environnement, au meme niveau que LM_BACKEND/
    // INIT_LLM ci-dessus. Vide par defaut : preserve la detection
    // automatique existante pour qui n'a pas besoin de LoRA.
    const quantization = models.isQuantizationOff ? 'none' : process.env.ACESTEP_QUANTIZATION || '';
    // Ne sert qu'à la page (ENGINE_PAGE=true). Gradio ne sert que les fichiers
    // de son répertoire de travail. Sans ce chemin, y construire un dataset depuis un dossier personnel échoue avec
    // InvalidPathError. GRADIO_ALLOWED_PATHS est inopérant ici : le pipeline
    // passe toujours allowed_paths à launch(), ce qui court-circuite la
    // variable d'environnement (gradio/blocks.py l. 2625).
    // Plusieurs dossiers : séparés par des virgules dans le .env.
    const extraAllowedPaths = (process.env.EXTRA_ALLOWED_PATHS || '')
      .split(',')
      .map(p => p.trim())
      .filter(Boolean);
    const args = [
      '-u',
      '-m', 'acestep.acestep_v15_pipeline',
      '--config_path', models.dit,
      '--port', String(port),
      '--init_service', 'true',
      '--init_llm', String(initLlm),
      ...(initLlm ? ['--lm_model_path', models.lm, '--backend', models.lmBackend] : []),
      '--enable-api',
      // The JSON routes alone: the Studio uses nothing of the Gradio page. ENGINE_PAGE=true builds it too, on the same port.
      ...(process.env.ENGINE_PAGE === 'true' ? [] : ['--no-page']),
      ...extraAllowedPaths.flatMap(p => ['--allowed-path', p]),
      '--offload_to_cpu', 'true',
      ...(quantization ? ['--quantization', quantization] : []),
    ];

    console.log(`[Pipeline] Starting: ${pythonPath} ${args.join(' ')}`);
    console.log(`[Pipeline] CWD: ${aceStepDir}`);

    const studioDir = path.resolve(aceStepDir, '..');
    try {
      this.process = spawn(pythonPath, args, this.engineSpawnOptions(aceStepDir));
    } catch (err) {
      // Windows can refuse the Python itself: index.ts prints the help, and the page shows it.
      this.state = 'error';
      this.lastError = err instanceof Error ? err.message : String(err);
      this.message = `Spawn failed: ${this.lastError}`;
      if (windowsBlockHint(err, studioDir)) this.blocked = { module: 'python', files: [pythonPath], exact: true, folder: studioDir };
      throw err;
    }

    const proc = this.process;
    proc.stdout!.on('data', (data: Buffer) => {
      this.ingestStdout(data.toString());
    });

    // stderr is inherited — writes directly to console (tqdm works)

    proc.on('exit', (code, signal) => {
      console.log(`[Pipeline] Process exited: code=${code} signal=${signal}`);
      if (this.process && this.process !== proc) return; // one that took its time to die: another runs since
      const leftover = this.router.flush();
      if (leftover) process.stdout.write(`[Engine] ${leftover}`);
      this.process = null;
      this.clearStartupTimer();
      this.stopHealthCheck();

      if (this.readyReject) {
        this.readyReject(new Error(`Pipeline exited during startup (code=${code})`));
        this.readyResolve = null;
        this.readyReject = null;
      }

      if (!this.isShuttingDown && !this.isStoppedForTraining) {
        this.lastError = `Process exited with code ${code}`;
        if (this.state === 'starting' || this.state === 'loading_model') {
          void this.restartUnlessBlocked(pythonPath, studioDir);
        } else {
          this.state = 'error';
          this.message = `Crashed (code ${code}). Restarting...`;
          this.scheduleRestart();
        }
      }
    });

    proc.on('error', (err) => {
      console.error(`[Pipeline] Spawn error:`, err);
      if (!proc.pid) this.process = null; // never started: no 'exit' will come
      this.state = 'error';
      this.lastError = err.message;
      this.message = `Spawn failed: ${err.message}`;
    });

    // Wait for readiness with timeout — don't block Express startup
    return new Promise<void>((resolve) => {
      this.readyResolve = () => resolve();
      this.readyReject = () => resolve(); // resolve anyway so Express starts

      this.startupTimer = setTimeout(() => {
        this.startupTimer = null;
        if (this.state !== 'ready') {
          this.readyResolve = null;
          this.readyReject = null;
          console.warn(`[Pipeline] Startup timeout (${startupTimeout}ms) — pipeline still loading, Express will start anyway`);
          resolve();
        }
      }, startupTimeout);
    });
  }

  /** "  Max Duration (with LM): 480s (8 min)" -- a line can arrive cut in two chunks, so the tail of the last one is kept. */
  private parseLimits(text: string) {
    const window = this.stdoutTail + text;
    this.stdoutTail = window.slice(-160);
    for (const [name, line] of LIMIT_LINES) {
      const read = window.match(line);
      if (read) this.limits[name] = parseInt(read[1], 10);
    }
  }

  private parseStdout(text: string) {
    this.parseLimits(text);
    if (text.includes('GPU Memory:') || text.includes('GPU Configuration')) {
      this.message = 'GPU detected, configuring...';
    }
    if (text.includes('Loading checkpoint') || text.includes('Initializing DiT') || text.includes('Attempting to load')) {
      this.state = 'loading_model';
      this.message = 'Loading AI model...';
    }
    if (text.includes('Loading') && text.includes('shards')) {
      const match = text.match(/(\d+)%/);
      if (match) {
        this.message = `Loading model: ${match[1]}%`;
      }
    }
    if (text.includes('DiT model initialized successfully')) {
      this.message = 'DiT model loaded, loading language model...';
    }
    if (text.includes('Initializing 5Hz LM') || text.includes('loading 5Hz LM tokenizer')) {
      this.message = 'Loading language model...';
    }
    if (text.includes('Running on local URL') || text.includes('Running on')) {
      this.onReady();
    }
  }

  private onReady() {
    this.state = 'ready';
    this.message = 'Pipeline running';
    this.startedAt = Date.now();

    // The browser is opened by index.ts as soon as the server listens (open-browser.ts), not here: at a first launch the
    // engine downloads its models for many minutes, and the first-launch screen has to be visible during that time.

    this.restartCount = 0;
    console.log('[Pipeline] Ready!');

    this.startHealthCheck();

    this.clearStartupTimer();
    if (this.readyResolve) {
      this.readyResolve();
      this.readyResolve = null;
      this.readyReject = null;
    }
  }

  /**
   * Number of consecutive failed probes tolerated before the engine is declared a zombie.
   *
   * The engine runs the language model's constrained decoding in its event loop, so it answers no probe while it
   * decodes: ~25 s on a GPU at a cold start, several minutes on a CPU. Killing it at 3 failures (30 s) cut those
   * calls short. The tolerated silence is PIPELINE_HEALTH_TOLERANCE_SEC if set, else ACESTEP_GENERATION_TIMEOUT
   * (the profile sets it to 3600 s on a CPU), never less than 120 s.
   */
  private healthFailureLimit(): number {
    const explicit = Number.parseInt(process.env.PIPELINE_HEALTH_TOLERANCE_SEC || '', 10);
    const generation = Number.parseInt(process.env.ACESTEP_GENERATION_TIMEOUT || '', 10);
    const toleranceSec = explicit > 0 ? explicit : Math.max(120, generation > 0 ? generation : 0);
    return Math.max(3, Math.ceil((toleranceSec * 1000) / config.pipeline.healthCheckInterval));
  }

  private startHealthCheck() {
    this.stopHealthCheck();
    const failureLimit = this.healthFailureLimit();
    let consecutiveFailures = 0;
    const intervalSec = Math.round(config.pipeline.healthCheckInterval / 1000);
    // The language model decodes in the engine's event loop (~25 s on a GPU), so a few missed probes during a
    // generation are normal: nothing is printed for the first 30 s, then a "busy" line every minute until the limit.
    const quietProbes = Math.min(failureLimit, Math.max(1, Math.ceil(30_000 / config.pipeline.healthCheckInterval)));
    const report = (why: string) => {
      if (consecutiveFailures < quietProbes || (consecutiveFailures - quietProbes) % 6 !== 0) return;
      console.warn(
        `[Pipeline] Engine busy or unreachable for ${consecutiveFailures * intervalSec} s (${why}, `
        + `restart after ${failureLimit * intervalSec} s)`,
      );
    };

    this.healthCheckTimer = setInterval(async () => {
      if (this.state !== 'ready' || this.isSwitchingModel) return;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(
          `http://localhost:${config.pipeline.port}/health`,
          { signal: controller.signal },
        );
        clearTimeout(timer);
        if (res.ok) {
          if (consecutiveFailures >= quietProbes) {
            console.log(`[Pipeline] Engine answering again after ${consecutiveFailures * intervalSec} s`);
          }
          consecutiveFailures = 0;
        } else {
          consecutiveFailures++;
          report(`HTTP ${res.status}`);
        }
      } catch {
        consecutiveFailures++;
        report('no response');
      }

      // Act only after a long enough silence: a busy engine (language model, CPU) is not a zombie
      if (consecutiveFailures >= failureLimit) {
        this.handleUnhealthy();
        consecutiveFailures = 0;
      }
    }, config.pipeline.healthCheckInterval);
  }

  private stopHealthCheck() {
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = null;
    }
  }

  private handleUnhealthy() {
    if (this.state !== 'ready') return;
    this.state = 'error';
    this.lastError = 'Pipeline unresponsive (zombie)';
    this.message = 'Pipeline stopped responding. Killing and restarting...';
    console.error('[Pipeline] Zombie detected, killing process...');
    this.stopHealthCheck();
    // Its 'exit' handler restarts it, once it is gone: planned here too, the restart was made twice, and two engines ran together.
    void this.killProcess().then(() => {
      // No sign of its end after the longest wait: restarted all the same.
      if (this.state === 'error' && !this.process && !this.isShuttingDown && !this.isStoppedForTraining) this.scheduleRestart();
    });
  }

  /**
   * Restart the engine on purpose, e.g. after a CUDA error that lost its context (every later generation fails until then).
   * The process is killed; its 'exit' handler restarts it with the usual backoff and limit (PIPELINE_MAX_RESTARTS), so an
   * engine that keeps failing does not loop for ever. Returns false when there is nothing to restart: the engine is not
   * managed by this server, is already restarting, or the server is shutting down / stopped for a training.
   */
  restartEngine(reason: string): boolean {
    if (this.isShuttingDown || this.isStoppedForTraining) return false;
    if (!this.process?.pid) return false;
    if (this.state === 'restarting' || this.state === 'error') return false;
    console.error(`[Pipeline] ${reason}: restarting the engine`);
    this.state = 'error';
    this.lastError = reason;
    this.message = 'Restarting the engine (CUDA error)...';
    this.stopHealthCheck();
    void this.killProcess();
    return true;
  }

  /** Resolves true as soon as the engine is ready, or false after `maxMs` (restart limit reached, slow start). */
  whenReady(maxMs: number, pollMs = 1000): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const deadline = Date.now() + maxMs;
      const check = () => {
        if (this.state === 'ready') return resolve(true);
        if (Date.now() >= deadline) return resolve(false);
        const timer = setTimeout(check, pollMs);
        timer.unref?.();
      };
      check();
    });
  }

  /**
   * After a crash during the start: a native file refused by Windows (Smart App Control) would stop every new start too, so
   * the file is named with what to do, and the engine stays stopped. Any other crash is followed by the usual restart.
   */
  private async restartUnlessBlocked(pythonPath: string, folder: string): Promise<void> {
    // Still "starting" meanwhile: a page opened now keeps asking, and will show the answer.
    this.state = 'starting';
    this.message = `${this.lastError}: looking for the cause...`;
    const blocked = await findBlockedFile(pythonPath, folder).catch(() => null);
    // Meanwhile the Studio was closed, a training took the card, or the engine was started again.
    if (this.isShuttingDown || this.isStoppedForTraining || this.process || this.state !== 'starting') return;
    this.state = 'error';
    if (!blocked) {
      this.scheduleRestart();
      return;
    }
    const names = blocked.files.map((f) => path.win32.basename(f)).join(', ') || blocked.module;
    this.lastError = `Windows refuse de charger ${names} (Smart App Control). Fermez le Studio, attendez 10 à 30 minutes, puis relancez-le : le refus se lève souvent tout seul.`;
    this.message = this.lastError;
    this.blocked = { ...blocked, folder };
    console.error(blockedFileHint(blocked, folder));
  }

  private scheduleRestart() {
    if (this.restartTimer) return;
    const { maxRestarts, backoffBase, backoffMax } = config.pipeline;

    if (this.restartCount >= maxRestarts) {
      this.state = 'error';
      this.message = `Max restarts (${maxRestarts}) exceeded. Manual intervention required.`;
      console.error(`[Pipeline] ${this.message}`);
      return;
    }

    const delay = Math.min(backoffBase * Math.pow(2, this.restartCount), backoffMax);
    this.restartCount++;
    this.state = 'restarting';
    this.message = `Restarting in ${Math.round(delay / 1000)}s (attempt ${this.restartCount}/${maxRestarts})`;
    console.log(`[Pipeline] ${this.message}`);

    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.isShuttingDown) {
        // Notify listeners to reset model state before restarting
        for (const cb of this.onRestartCallbacks) {
          try { cb(); } catch {}
        }
        this.start().catch(err => {
          console.error('[Pipeline] Restart failed:', err);
        });
      }
    }, delay);
  }

  private clearRestartTimer() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  /** The start-up delay only concerns the engine being started: once it is ready, stopped or gone, it must not speak. */
  private clearStartupTimer() {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
  }

  /**
   * How the engine is started: its folder, its output, its environment. Outside Windows it leads its own process group, so
   * that stopping it reaches the children it started too (killProcess signals the group). Ctrl+C in the terminal then goes
   * to the server only, whose SIGINT handler stops the engine.
   */
  engineSpawnOptions(cwd?: string): SpawnOptions {
    return {
      ...(cwd ? { cwd } : {}),
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'inherit'],  // stderr=inherit for tqdm progress bars
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8',
        ACESTEP_SAVE_MEMORY: '1',  // skip storing intermediate GPU tensors between generations
        ACESTEP_OFFLOAD_TO_CPU: '1',  // LM unloads from GPU when DiT runs (persists across model switches)
        ACESTEP_STUDIO_EVENTS: '1',  // the engine prints download events on stdout (acestep/download_events.py)
        ACESTEP_LM_OFFLOAD_TO_CPU: '1',
        // The VAE chosen in the Create panel (services/vae-choice.ts); the engine reads it at start.
        ACESTEP_VAE_CHECKPOINT: readVaeChoice(),
        // Without it the engine answers nothing (engine-door.ts). Not an argument: any program can read those.
        ACESTEP_API_KEY: ENGINE_KEY,
        // Small card (HW_MODE=stream): the engine stays on the processor and streams the DiT blocks through the card.
        ...(isStreamMode() ? { ACESTEP_SMALL_GPU_STREAM: '1' } : {}),
        // Processor mode is a choice, not a failure: the engine then skips its "GPU NOT DETECTED" advice block.
        ...(isCpuMode() ? { ACESTEP_CPU_MODE: '1' } : {}),
        ...pagePackagesEnv(),
      },
    };
  }

  /**
   * Stops the engine and its children: SIGTERM, then SIGKILL after KILL_GRACE_MS if it is still there (taskkill /T /F on Windows). The promise
   * settles once the process has exited, or at most KILL_WAIT_MAX_MS after SIGKILL, so a caller can wait for the card to be
   * free (shutdown before the Studio exits, a training) and is never stuck. Callers that do not wait lose nothing.
   */
  private killProcess(): Promise<void> {
    this.clearStartupTimer();
    const proc = this.process;          // capture : évite de tuer un futur process
    this.process = null;
    if (!proc?.pid) return this.ending;
    if (proc.exitCode != null || proc.signalCode != null) return Promise.resolve();

    // A process started here leads its own group (engineSpawnOptions): the signal goes to the group, the engine's children
    // included. Anything else (an engine started otherwise, a test double) gets it alone, as before.
    const pid = proc.pid;
    const group = process.platform !== 'win32' && proc instanceof ChildProcess;
    const signal = (sig: NodeJS.Signals) => {
      if (group) {
        try { process.kill(-pid, sig); return; } catch { /* no such group: fall back to the process */ }
      }
      try { proc.kill(sig); } catch { /* already dead */ }
    };
    let killTimer: NodeJS.Timeout | null = null;
    let maxTimer: NodeJS.Timeout | null = null;
    const exited = new Promise<void>((resolve) => {
      if (typeof proc.once !== 'function') { resolve(); return; }
      proc.once('exit', () => resolve());
      maxTimer = setTimeout(resolve, KILL_GRACE_MS + KILL_WAIT_MAX_MS);
    });
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
      } else {
        signal('SIGTERM');
        killTimer = setTimeout(() => signal('SIGKILL'), KILL_GRACE_MS);
      }
    } catch {
      // Process may already be dead
    }
    this.ending = exited.finally(() => {
      if (killTimer) clearTimeout(killTimer);
      if (maxTimer) clearTimeout(maxTimer);
      // The engine is gone; a child still in its group (one that ignored SIGTERM) would keep memory or the card.
      if (group) { try { process.kill(-pid, 'SIGKILL'); } catch { /* the group is empty */ } }
    });
    return this.ending;
  }

/** Arrêt temporaire (entraînement LoRA) : libère la VRAM, restart possible. */
  async stopForTraining(): Promise<void> {
    this.isStoppedForTraining = true;
    this.clearRestartTimer();
    this.stopHealthCheck();
    console.log('[Pipeline] Stopping to free VRAM for training...');
    await this.killProcess();
    this.state = 'stopped';
    this.message = 'Stopped (training)';
  }

  async shutdown(): Promise<void> {
    this.isShuttingDown = true;
    this.clearRestartTimer();
    this.stopHealthCheck();
    console.log('[Pipeline] Shutting down...');
    await this.killProcess();
    this.state = 'stopped';
    this.message = 'Stopped';
  }
}

export const pipelineManager = new PipelineManager();
