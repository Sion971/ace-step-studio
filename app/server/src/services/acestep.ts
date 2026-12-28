import { writeFile, mkdir, copyFile, readFile } from 'fs/promises';
import { parseSeeds } from './seed-info.js';
import { existsSync } from 'fs';
import path from 'path';
import os from 'os';
import { localAudioFile, isInsideAny, removeEngineOutput, studioAudioPath } from './local-audio.js';

import { fileURLToPath } from 'url';
import { config } from '../config/index.js';
import { getAudioDuration } from './audio-duration.js';
import { estimateDurationFromLyrics } from './lyrics-duration.js';
import { describeGenerationArgs } from './generation-log.js';
import { buildTrackInstruction, isTrackTask, validateTrackTask } from './track-tasks.js';
import { captionFor } from './empty-style.js';
import { hasSungLyrics } from './sung-lyrics.js';
import { clampLevel, mixSkipReason, mixStemWithSource, shouldMix } from './track-mix.js';
import { classifyGenerationFailure, friendlyTimeoutMessage, friendlyCudaRestartMessage, CudaFailureTracker } from './generation-errors.js';
import { setGenerationInProgress } from './loaded-models.js';
import { work } from './work.js';
import { pipelineManager } from './pipeline-manager.js';
import { isModelSwitching, waitForModelSwitch } from './model-switch.js';
import { isEngineAvailable } from './engine-available.js';
import { engineFetch } from './engine-door.js';
import { gradioAudioExtension } from './gradio-audio-ext.js';
import { runEngineGeneration } from './engine-generate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AUDIO_DIR = config.storage.audioDir;

const ACESTEP_API = config.acestep.apiUrl;

// Resolve ACE-Step path (from env or default relative path)
function resolveAceStepPath(): string {
  const envPath = process.env.ACESTEP_PATH;
  if (envPath) {
    return path.isAbsolute(envPath) ? envPath : path.resolve(process.cwd(), envPath);
  }
  // Default: next to app/, at the root of the Studio, as in config/index.ts (run.sh and run.bat always give ACESTEP_PATH).
  return path.resolve(__dirname, '../../../../ACE-Step-1.5');
}

// Resolve Python path cross-platform (supports venv and portable installations)
export function resolvePythonPath(baseDir: string): string {
  // Allow explicit override via env var (resolve to absolute path)
  if (process.env.PYTHON_PATH) {
    const envPath = process.env.PYTHON_PATH;
    return path.isAbsolute(envPath) ? envPath : path.resolve(envPath);
  }

  const isWindows = process.platform === 'win32';
  const pythonExe = isWindows ? 'python.exe' : 'python';

  // Check for portable installation first (python_embeded)
  const portablePath = path.join(baseDir, 'python_embeded', pythonExe);
  if (existsSync(portablePath)) {
    return portablePath;
  }

  // ACE-Step-Studio portable: python/ in project root (sibling of ACE-Step-1.5/)
  const studioPortablePath = path.join(baseDir, '..', 'python', pythonExe);
  if (existsSync(studioPortablePath)) {
    return studioPortablePath;
  }

  // Check common venv directory names (Pinokio uses 'env', others use '.venv' or 'venv')
  const venvDirs = ['env', '.venv', 'venv'];
  for (const venvDir of venvDirs) {
    const venvPython = isWindows
      ? path.join(baseDir, venvDir, 'Scripts', pythonExe)
      : path.join(baseDir, venvDir, 'bin', 'python');
    if (existsSync(venvPython)) {
      return venvPython;
    }
  }

  // Fallback to first option (will produce a clear error if not found)
  if (isWindows) {
    return path.join(baseDir, 'env', 'Scripts', pythonExe);
  }
  return path.join(baseDir, 'env', 'bin', 'python');
}

const ACESTEP_DIR = resolveAceStepPath();

// ---------------------------------------------------------------------------
// Generation: named fields for the engine's JSON route (acestep/studio_api)
// ---------------------------------------------------------------------------

/**
 * Resolve an audio URL (e.g. /audio/file.mp3) to an absolute local file path: never out of the audio folder, an absolute path
 * only inside the engine's folders, '' when there is no such file (see studioAudioPath in local-audio.ts).
 */
export function resolveAudioPath(audioUrl: string): string {
  return studioAudioPath(audioUrl, AUDIO_DIR, engineOutputRoots());
}

/**
 * The file the engine reads for a source or reference audio: the local file itself (the engine runs on this machine), or
 * a download of an http URL. Null when there is no such file.
 */
export async function prepareAudioPath(audioUrl: string | undefined): Promise<string | null> {
  if (!audioUrl) return null;
  const filePath = resolveAudioPath(audioUrl);
  if (filePath && existsSync(filePath)) return filePath;
  if (audioUrl.startsWith('http')) {
    try {
      const response = await fetch(audioUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const dir = path.resolve(ACESTEP_DIR, '..', 'temp', 'studio-api', `ref-${Date.now()}`);
      await mkdir(dir, { recursive: true });
      const dest = path.join(dir, path.basename(new URL(audioUrl).pathname) || 'audio');
      await writeFile(dest, Buffer.from(await response.arrayBuffer()));
      return dest;
    } catch (error) {
      console.warn(`[Engine] Could not download ${audioUrl}:`, error);
      return null;
    }
  }
  console.warn(`[Engine] Audio file not found: ${filePath || audioUrl}`);
  return null;
}

/**
 * The named fields of the engine's generation route (generation.FIELDS in acestep/studio_api/generation.py; the names of
 * the page's generate button in generation_run_wiring.py, which the engine still runs).
 */
async function buildGenerationRequest(params: GenerationParams): Promise<Record<string, unknown>> {
  const caption = captionFor(params);
  const prompt = params.customMode ? caption : (params.songDescription || caption);
  const lyrics = params.instrumental ? '' : (params.lyrics || '');
  const isThinking = params.thinking ?? false;
  const isEnhance = params.enhance ?? false;

  const referenceAudio = await prepareAudioPath(params.referenceAudioUrl);
  const sourceAudio = await prepareAudioPath(params.sourceAudioUrl);

  const needsSource = params.taskType === 'cover' || params.taskType === 'audio2audio' || params.taskType === 'repaint' || isTrackTask(params.taskType);
  if (needsSource && params.sourceAudioUrl && sourceAudio === null) {
    throw new Error(`Source audio file could not be loaded from: ${params.sourceAudioUrl}. Make sure the file was uploaded successfully.`);
  }

  const useCot = isEnhance || isThinking;
  // Duration left on "auto": without the language model the engine falls back to 120 s, too short for long lyrics (it skips words). The
  // length is then estimated from the lyrics. A cover or a repaint takes the length of its source, and the language model chooses its own.
  const wantsAutoDuration = !(params.duration && params.duration > 0);
  const isSourceTask = params.taskType === 'cover' || params.taskType === 'audio2audio' || params.taskType === 'repaint' || isTrackTask(params.taskType);
  let audioDuration = params.duration && params.duration > 0 ? params.duration : -1;
  if (wantsAutoDuration && !useCot && !isSourceTask && !params.instrumental && process.env.STUDIO_AUTO_DURATION !== 'off') {
    const limits = pipelineManager.getLimits();
    const estimate = estimateDurationFromLyrics(lyrics, { bpm: params.bpm, maxSeconds: Math.min(limits?.withoutLm ?? 240, 300) });
    if (estimate !== null) {
      audioDuration = estimate;
      console.log(`[Duration] auto: ${estimate} s estimated from the lyrics (STUDIO_AUTO_DURATION=off to keep the engine's 120 s)`);
    }
  }
  const isTurbo = (params.ditModel || '').includes('turbo') && !(params.ditModel || '').includes('merge');
  const taskType = (params.taskType === 'audio2audio' ? 'cover' : params.taskType) || 'text2music';

  return {
    captions: prompt,
    lyrics,
    bpm: params.bpm && params.bpm > 0 ? params.bpm : 0,
    key_scale: params.keyScale || '',
    time_signature: params.timeSignature || '',
    vocal_language: params.vocalLanguage || 'en',
    inference_steps: Math.min(params.inferenceSteps ?? 8, isTurbo ? 20 : 200),
    guidance_scale: params.guidanceScale ?? 7.0,
    random_seed_checkbox: params.randomSeed !== false,
    seed: String(params.seed ?? -1),
    reference_audio: referenceAudio,
    audio_duration: audioDuration,
    batch_size_input: Math.min(Math.max(params.batchSize ?? 1, 1), 16),
    src_audio: sourceAudio,
    text2music_audio_code_string: params.audioCodes || '',
    repainting_start: params.repaintingStart ?? 0.0,
    repainting_end: params.repaintingEnd ?? -1,
    instruction_display_gen: params.instruction || buildTrackInstruction(taskType, params.trackName, params.completeTrackClasses) || (
      taskType === 'cover' ? 'Generate audio semantic tokens based on the given conditions:' :
      taskType === 'repaint' ? 'Repaint the mask area based on the given conditions:' :
      'Fill the audio semantic mask based on the given conditions:'
    ),
    audio_cover_strength: params.audioCoverStrength ?? 1.0,
    cover_noise_strength: params.coverNoiseStrength ?? 0.0,
    task_type: taskType,
    no_fsq: false,
    use_adg: params.useAdg ?? false,
    cfg_interval_start: params.cfgIntervalStart ?? 0.0,
    cfg_interval_end: params.cfgIntervalEnd ?? 1.0,
    shift: Math.max(params.shift ?? 3.0, 1.0),
    infer_method: params.inferMethod || 'ode',
    sampler_mode: params.samplerMode || 'euler',
    scheduler_type: params.schedulerType || 'linear',
    velocity_norm_threshold: params.velocityNormThreshold ?? 0.0,
    velocity_ema_factor: params.velocityEmaFactor ?? 0.0,
    // DCW (Differential Correction in Wavelet domain) — CVPR 2026 quality boost
    // Repli sur isTurbo (deja calcule plus haut, deja utilise pour
    // inference_steps) plutot que true fixe — confirme en pratique : ACE-
    // Step-1.5 lui-meme n'implemente pas de resolution automatique
    // turbo/non-turbo pour ce reglage cote API (contrairement a son
    // interface Gradio native, qui a ce comportement depuis longtemps).
    // Sans repli explicite ici, tout modele non-turbo (base/sft) recevait
    // dcw_enabled=true par defaut, produisant un son deforme/granuleux —
    // voir upstream issue #1259.
    dcw_enabled: params.dcwEnabled ?? isTurbo,
    dcw_mode: params.dcwMode || 'double',
    dcw_scaler: params.dcwScaler ?? 0.05,
    dcw_high_scaler: params.dcwHighScaler ?? 0.02,
    dcw_wavelet: params.dcwWavelet || 'haar',
    custom_timesteps: params.customTimesteps || '',
    audio_format: params.audioFormat || 'mp3',
    mp3_bitrate: params.mp3Bitrate || '128k',
    mp3_sample_rate: params.mp3SampleRate ?? 48000,
    lm_temperature: params.lmTemperature ?? 0.85,
    think_checkbox: isThinking,
    lm_cfg_scale: Math.max(params.lmCfgScale ?? 2.0, 1.0),
    lm_top_k: params.lmTopK ?? 0,
    lm_top_p: params.lmTopP ?? 0.9,
    lm_negative_prompt: params.lmNegativePrompt || 'NO USER INPUT',
    use_cot_metas: useCot ? (params.useCotMetas ?? true) : false,
    use_cot_caption: useCot ? (params.useCotCaption ?? true) : false,
    use_cot_language: useCot ? (params.useCotLanguage ?? true) : false,
    constrained_decoding_debug: params.constrainedDecodingDebug ?? false,
    allow_lm_batch: params.allowLmBatch ?? true,
    auto_score: params.getScores ?? false,
    // No lyric timing without words to sing (an instrumental): the engine would run an alignment pass for nothing.
    auto_lrc: (params.getLrc ?? false) && hasSungLyrics(lyrics),
    score_scale: params.scoreScale ?? 0.5,
    lm_batch_chunk_size: params.lmBatchChunkSize ?? 8,
    track_name: params.trackName || null,
    complete_track_classes: params.completeTrackClasses || [],
    enable_normalization: params.enableNormalization ?? true,
    normalization_db: params.normalizationDb ?? -1.0,
    fade_in_duration: params.fadeInDuration ?? 0.0,
    fade_out_duration: params.fadeOutDuration ?? 0.0,
    latent_shift: params.latentShift ?? 0.0,
    latent_rescale: params.latentRescale ?? 1.0,
    repaint_mode: params.repaintMode || 'balanced',
    repaint_strength: params.repaintStrength ?? 0.5,
    // Retake — variance-preserving blend with an independent noise draw
    retake_variance: params.retakeVariance ?? 0.0,
    retake_seed: params.retakeSeed ?? -1,
    // Flow-edit (#1156) — text-edit overlay morphing src toward target
    flow_edit_morph: params.flowEditMorph ?? false,
    flow_edit_source_caption: params.flowEditSourceCaption ?? '',
    flow_edit_source_lyrics: params.flowEditSourceLyrics ?? '',
    flow_edit_n_min: params.flowEditNMin ?? 0.0,
    flow_edit_n_max: params.flowEditNMax ?? 1.0,
    flow_edit_n_avg: params.flowEditNAvg ?? 1,
    autogen_checkbox: params.autogen ?? false,
  };
}

/** Copy a song the engine wrote to the Studio's audio folder (same machine), or fetch it from the engine. */
async function copyEngineAudioFile(enginePath: string, destPath: string): Promise<void> {
  await mkdir(path.dirname(destPath), { recursive: true });
  if (existsSync(enginePath)) {
    await copyFile(enginePath, destPath);
    return;
  }
  const response = await engineFetch(`/v1/audio?path=${encodeURIComponent(enginePath)}`);
  if (!response.ok) throw new Error(`Failed to fetch the song from the engine: ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0) throw new Error('The song fetched from the engine is empty');
  const tmpPath = destPath + '.tmp';
  await writeFile(tmpPath, buffer);
  const { rename } = await import('fs/promises');
  await rename(tmpPath, destPath);
}

// ---------------------------------------------------------------------------
// Generation types & interfaces (unchanged public API)
// ---------------------------------------------------------------------------

export interface GenerationParams {
  // Mode
  customMode: boolean;

  // Simple Mode
  songDescription?: string;

  // Custom Mode
  lyrics: string;
  style: string;
  title: string;

  // Common
  instrumental: boolean;
  vocalLanguage?: string;

  // Music Parameters
  duration?: number;
  bpm?: number;
  keyScale?: string;
  timeSignature?: string;

  // Generation Settings
  inferenceSteps?: number;
  guidanceScale?: number;
  batchSize?: number;
  randomSeed?: boolean;
  seed?: number;
  thinking?: boolean;
  enhance?: boolean;
  audioFormat?: 'mp3' | 'flac';
  inferMethod?: 'ode' | 'sde';
  shift?: number;

  // LM Parameters
  lmTemperature?: number;
  lmCfgScale?: number;
  lmTopK?: number;
  lmTopP?: number;
  lmNegativePrompt?: string;
  lmBackend?: 'pt' | 'vllm';
  lmModel?: string;

  // Expert Parameters
  referenceAudioUrl?: string;
  sourceAudioUrl?: string;
  referenceAudioTitle?: string;
  sourceAudioTitle?: string;
  audioCodes?: string;
  repaintingStart?: number;
  repaintingEnd?: number;
  instruction?: string;
  audioCoverStrength?: number;
  taskType?: string;
  useAdg?: boolean;
  cfgIntervalStart?: number;
  cfgIntervalEnd?: number;
  customTimesteps?: string;
  useCotMetas?: boolean;
  useCotCaption?: boolean;
  useCotLanguage?: boolean;
  autogen?: boolean;
  constrainedDecodingDebug?: boolean;
  allowLmBatch?: boolean;
  getScores?: boolean;
  getLrc?: boolean;
  scoreScale?: number;
  lmBatchChunkSize?: number;
  trackName?: string;
  completeTrackClasses?: string[];
  /** Lego / Complete : fabriquer aussi un mix (audio source + nouvelle piste). */
  mixWithSource?: boolean;
  /** Niveau de la nouvelle piste dans le mix, en % (defaut 80). */
  mixStemLevel?: number;
  isFormatCaption?: boolean;

  // v1.5 XL parameters
  coverNoiseStrength?: number;
  samplerMode?: string;
  schedulerType?: string;
  velocityNormThreshold?: number;
  velocityEmaFactor?: number;

  // DCW (Differential Correction in Wavelet domain) — CVPR 2026 quality boost
  dcwEnabled?: boolean;
  dcwMode?: 'low' | 'high' | 'double' | 'pix';
  dcwScaler?: number;
  dcwHighScaler?: number;
  dcwWavelet?: string;

  // Retake — variance-preserving blend with an independent noise draw
  retakeSeed?: number;
  retakeVariance?: number;

  // Flow-edit (#1156) — text-edit overlay morphing src toward target prompt/lyrics
  flowEditMorph?: boolean;
  flowEditSourceCaption?: string;
  flowEditSourceLyrics?: string;
  flowEditNMin?: number;
  flowEditNMax?: number;
  flowEditNAvg?: number;

  mp3Bitrate?: string;
  mp3SampleRate?: number;
  enableNormalization?: boolean;
  normalizationDb?: number;
  fadeInDuration?: number;
  fadeOutDuration?: number;
  latentShift?: number;
  latentRescale?: number;
  repaintMode?: 'conservative' | 'balanced' | 'aggressive' | 'most_natural';
  repaintStrength?: number;

  // Model selection
  ditModel?: string;
}

export interface GenerationResult {
  audioUrls: string[];
  /** Lego / Complete with a mix: how many of the first audioUrls are the new track alone (the mixes follow). */
  stemCount?: number;
  duration: number;
  bpm?: number;
  keyScale?: string;
  timeSignature?: string;
  status: string;
  generationTime?: number;
  /** The LM, diffusion and audio-decoding times the engine reports (parseStageTimes); the benchmark shows them. */
  stages?: StageTimes;
  lrcData?: (string | null)[];
  seeds?: number[];
}

interface JobStatus {
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  queuePosition?: number;
  etaSeconds?: number;
  progress?: number;
  stage?: string;
  result?: GenerationResult;
  error?: string;
}

interface ActiveJob {
  params: GenerationParams;
  startTime: number;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  taskId?: string;
  result?: GenerationResult;
  error?: string;
  /** When it ended, done or failed. */
  endedAt?: number;
  /** Called once the engine is done with it, before the next one starts (not waited for). */
  onEnd?: (jobId: string) => Promise<void>;
  rawResponse?: unknown;
  queuePosition?: number;
  progress?: number;
  stage?: string;
}

const activeJobs = new Map<string, ActiveJob>();

// Every 10 minutes, the jobs that ended more than an hour ago are forgotten (see cleanupOldJobs)
setInterval(() => cleanupOldJobs(3600000), 600000);

// Job queue for sequential processing (GPU can only handle one job at a time)
const jobQueue: string[] = [];
let isProcessingQueue = false;

/** How long a song waits for whoever holds the card (stems: some seconds; Whisper or an AI cover: a minute or more). */
const CARD_WAIT_MAX_MS = 5 * 60_000;

// A CUDA error that loses the engine's context makes every later generation fail: the engine is restarted (see processQueue).
const cudaFailures = new CudaFailureTracker();
const ENGINE_RESTART_WAIT_MAX_MS = 5 * 60_000;

// Health check - verify the engine is reachable
export async function checkSpaceHealth(): Promise<boolean> {
  return isEngineAvailable();
}

// Discover endpoints (for compatibility)
export async function discoverEndpoints(): Promise<unknown> {
  return { provider: 'acestep-gradio', endpoint: ACESTEP_API };
}

// ---------------------------------------------------------------------------
// Job queue
// ---------------------------------------------------------------------------

async function processQueue(): Promise<void> {
  if (isProcessingQueue) return;
  isProcessingQueue = true;
  const held = work.begin('song');

  while (jobQueue.length > 0) {
    const jobId = jobQueue[0];
    const job = activeJobs.get(jobId);

    if (job && job.status === 'queued') {
      // Two on the card run out of memory (a CUDA error can even cost the engine its context).
      if (work.isCardHeld()) {
        const who = work.cardHolders().join(', ');
        const askedAt = Date.now();
        console.log(`[queue] the card is in use (${who}): the next generation waits for it`);
        if (await work.until(() => !work.isCardHeld() || job.status !== 'queued', CARD_WAIT_MAX_MS)) {
          console.log(`[queue] the card is free after ${((Date.now() - askedAt) / 1000).toFixed(1)} s`);
        } else {
          console.warn(`[queue] the card is still in use (${who}) after ${CARD_WAIT_MAX_MS / 1000} s: the generation starts anyway`);
        }
      }
    }
    if (job && job.status === 'queued') {
      try {
        await processGeneration(jobId, job.params, job);
        if (activeJobs.get(jobId)?.status !== 'failed') cudaFailures.succeeded();
      } catch (error: any) {
        const msg = error?.message || String(error);
        job.status = 'failed';
        const failure = classifyGenerationFailure(msg);
        job.error = failure === 'timeout' ? friendlyTimeoutMessage(msg) : failure === 'cancelled' ? 'Cancelled by user' : msg;
        if (failure === 'cancelled') {
          console.log(`[${jobId}] Generation cancelled by the user`);
        } else if (failure === 'timeout') {
          console.error(`\n\u23f1\ufe0f [${jobId}] GENERATION TIMED OUT`);
          console.error(`   ${job.error}\n`);
        } else if (failure === 'out-of-memory') {
          console.error(`\n❌ [${jobId}] NOT ENOUGH GPU MEMORY`);
          console.error(`   ${msg.match(/need ~[\d.]+ GB, only [\d.]+ GB available/)?.[0] || msg}`);
          console.error(`   Reduce duration/batch or switch to a lighter model\n`);
        } else {
          console.error(`[${jobId}] Generation failed: ${msg}`);
        }

        // Lost CUDA context ("Sticky error"): the engine is alive but every CUDA call fails until it is restarted. Restart it,
        // and hold the queue until it is back, so the jobs behind this one are not lost against a dying engine.
        if (cudaFailures.failed(msg)) {
          job.error = friendlyCudaRestartMessage(msg);
          if (pipelineManager.restartEngine('CUDA context lost')) {
            console.log('[queue] the engine restarts after a CUDA error: the next generation waits for it');
            const back = await pipelineManager.whenReady(ENGINE_RESTART_WAIT_MAX_MS);
            console.log(back ? '[queue] the engine is back' : '[queue] the engine is not back yet: the next generations may fail');
          }
        }
      }
    }

    // Remove from queue after processing (whether success or failure). By its id, not by its place: a cancel (cancelJob,
    // cancelAllJobs) may already have taken it out, and then the first job of the queue is the next one, which must not be lost.
    removeFromQueue(jobId);
    if (job) {
      job.endedAt = Date.now();
      job.onEnd?.(jobId).catch((error) => console.error(`[${jobId}] the end of the song could not be recorded:`, error));
    }
  }

  isProcessingQueue = false;
  held.end();
}

/** Puts a generation in the queue. `onEnd`: what to do when the engine is done with it, whether it was made or failed. */
export async function generateMusicViaAPI(params: GenerationParams, onEnd?: ActiveJob['onEnd']): Promise<{ jobId: string }> {
  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

  // Queue limit: max 10 jobs
  const MAX_QUEUE_SIZE = 10;
  if (jobQueue.length >= MAX_QUEUE_SIZE) {
    throw new Error(`Queue is full (${MAX_QUEUE_SIZE} jobs). Wait for current jobs to finish.`);
  }

  const job: ActiveJob = {
    params,
    startTime: Date.now(),
    status: 'queued',
    queuePosition: jobQueue.length + 1,
    onEnd,
  };

  activeJobs.set(jobId, job);
  jobQueue.push(jobId);

  // Job queued

  // Start processing the queue (will be a no-op if already processing)
  processQueue().catch(err => console.error('Queue processing error:', err));

  return { jobId };
}

// ---------------------------------------------------------------------------
// processGeneration — Gradio only
// ---------------------------------------------------------------------------

async function processGeneration(
  jobId: string,
  params: GenerationParams,
  job: ActiveJob,
): Promise<void> {
  job.status = 'running';
  job.stage = 'starting';

  // Guard: cover/audio2audio requires a source or audio codes
  if ((params.taskType === 'cover' || params.taskType === 'audio2audio') && !params.sourceAudioUrl && !params.audioCodes) {
    job.status = 'failed';
    job.error = `task_type='${params.taskType}' requires a source audio or audio codes`;
    return;
  }

  // Lego / Extract / Complete : base model, source audio and track are required by the engine
  const trackError = validateTrackTask(params);
  if (trackError) {
    job.status = 'failed';
    job.error = trackError;
    return;
  }

  // Wait for the engine if it's loading/switching
  let engineUp = await isEngineAvailable();
  if (!engineUp) {
    job.stage = 'modelLoading'; // i18n key (SongList shows t(stage)): "Chargement du modèle..."
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 2000));
      engineUp = await isEngineAvailable();
      if (engineUp) break;
    }
    if (!engineUp) {
      job.status = 'failed';
      job.error = 'The engine is not available after 2 minutes';
      return;
    }
  }

  // A model being loaded (the model was just changed in the Create tab): the engine answers but cannot generate yet.
  if (isModelSwitching()) {
    job.stage = 'modelLoading'; // i18n key (SongList shows t(stage)): "Chargement du modèle..."
    console.log(`[${jobId}] Waiting for the model change to finish before generating...`);
    if (!(await waitForModelSwitch(5 * 60_000))) {
      job.status = 'failed';
      job.error = 'The model was still loading after 5 minutes';
      return;
    }
    if (activeJobs.get(jobId)?.status === 'failed') throw new Error('Cancelled by user'); // cancelled during the wait
  }

  await processGenerationViaEngine(jobId, params, job);
}

async function processGenerationViaEngine(
  jobId: string,
  params: GenerationParams,
  job: ActiveJob,
): Promise<void> {
  const args = await buildGenerationRequest(params);
  let loraSnapshot;
  try {
    loraSnapshot = (await import('../routes/lora.js')).getLoraState();
  } catch {}
  console.log(describeGenerationArgs(args, loraSnapshot));

  job.stage = 'generating';

  // Signal that generation is in progress (blocks model switch)
  setGenerationInProgress(true);

  let result;
  try {
    result = await runEngineGeneration(args, { apiUrl: ACESTEP_API });
  } finally {
    setGenerationInProgress(false);
  }
  const genDetails = result.generation_info;
  const genStatus = result.status;
  const genSeed = result.seed;
  const lrcData = (result.lrcs || []).filter((lrc) => /\[\d{2}:\d{2}/.test(lrc));
  const audioPaths = (result.audio_paths || []).filter((p) => isAudioFile(p));
  if (audioPaths.length === 0) {
    throw new Error(`The engine returned no audio files. Status: ${genStatus || 'unknown'}. Details: ${genDetails || 'none'}`);
  }

  // Copy the songs to local storage
  const audioUrls: string[] = [];
  let actualDuration = 0;
  const audioFormat = params.audioFormat ?? 'mp3';

  for (const enginePath of audioPaths) {
    const ext = gradioAudioExtension(enginePath, audioFormat);
    const filename = `${jobId}_${audioUrls.length}${ext}`;
    const destPath = path.join(AUDIO_DIR, filename);

    await copyEngineAudioFile(enginePath, destPath);

    if (audioUrls.length === 0) {
      actualDuration = getAudioDuration(destPath);
    }

    audioUrls.push(`/audio/${filename}`);
    await removeEngineOutput(enginePath, destPath, path.join(ACESTEP_DIR, 'gradio_outputs'));
  }

  let stemCount: number | undefined;
  // Lego / Complete : the engine returns only the NEW track. A second file mixes it with the source audio.
  if (params.sourceAudioUrl && isTrackTask(params.taskType)) {
    const sourcePath = resolveAudioPath(params.sourceAudioUrl);
    const sourceDuration = existsSync(sourcePath) ? getAudioDuration(sourcePath) : 0;
    const skipReason = mixSkipReason(params, sourceDuration);
    if (skipReason) console.log(`[Mix] no mix made: ${skipReason}`);
    if (shouldMix(params, sourceDuration)) {
      if (!existsSync(sourcePath)) {
        console.warn(`[Mix] source audio not found on disk (${params.sourceAudioUrl}), no mix made`);
      } else {
        const stems = [...audioUrls];
        stemCount = stems.length;
        for (let i = 0; i < stems.length; i++) {
          const ext = path.extname(stems[i]);
          const mixName = `${jobId}_mix_${i}${ext}`;
          const ok = await mixStemWithSource(sourcePath, path.join(AUDIO_DIR, path.basename(stems[i])), path.join(AUDIO_DIR, mixName), clampLevel(params.mixStemLevel));
          if (ok) audioUrls.push(`/audio/${mixName}`);
        }
        if (audioUrls.length === stems.length) stemCount = undefined;
        console.log(`[Mix] ${audioUrls.length - stems.length} mix(es) made at ${clampLevel(params.mixStemLevel)} % of the new track`);
      }
    }
  }

  // Parse metadata from generation details if available
  const metas = parseGenerationDetails(genDetails);

  const finalDuration = actualDuration > 0
    ? actualDuration
    : (metas.duration || params.duration || 0);

  const generationTime = Math.round((Date.now() - job.startTime) / 1000);

  job.status = 'succeeded';
  job.result = {
    audioUrls,
    stemCount,
    duration: finalDuration,
    bpm: metas.bpm || params.bpm,
    keyScale: metas.keyScale || params.keyScale,
    timeSignature: metas.timeSignature || params.timeSignature,
    generationTime,
    stages: parseStageTimes(genDetails),
    lrcData,
    seeds: parseSeeds(genSeed),
    status: 'succeeded',
  };
  job.rawResponse = { genDetails, genStatus };
}

function isAudioFile(name: string): boolean {
  return /\.(mp3|flac|wav|ogg|m4a)$/i.test(name);
}

export interface StageTimes { lmSeconds?: number; ditSeconds?: number; vaeSeconds?: number }

/**
 * The time of each stage, from the engine's generation info (acestep/ui/gradio/events/results/generation_info.py): the LM
 * phase, and the DiT phase split into diffusion and audio decoding when the engine names the decoding ("VAE decode").
 */
export function parseStageTimes(details: string | undefined): StageTimes | undefined {
  if (!details) return undefined;
  const read = (label: string) => {
    const m = details.match(new RegExp(`- ${label}[^:\\n]*:\\s*([\\d.]+)s`));
    return m ? parseFloat(m[1]) : undefined;
  };
  const lm = read('LM phase');
  const dit = read('DiT phase');
  const vae = read('VAE decode');
  if (lm === undefined && dit === undefined) return undefined;
  const out: StageTimes = {};
  if (lm !== undefined) out.lmSeconds = lm;
  if (dit !== undefined) out.ditSeconds = vae !== undefined ? Math.round((dit - vae) * 100) / 100 : dit;
  if (vae !== undefined) out.vaeSeconds = vae;
  return out;
}

function parseGenerationDetails(details: string | undefined): {
  bpm?: number;
  duration?: number;
  keyScale?: string;
  timeSignature?: string;
} {
  if (!details) return {};
  try {
    // Generation details may contain key-value pairs
    const bpmMatch = details.match(/BPM:\s*(\d+)/i);
    const durationMatch = details.match(/Duration:\s*([\d.]+)/i);
    const keyMatch = details.match(/Key:\s*([A-G][#b♯♭]?\s*(?:major|minor))/i);
    const timeMatch = details.match(/Time Signature:\s*(\d+(?:\/\d+)?)/i);
    return {
      bpm: bpmMatch ? parseInt(bpmMatch[1]) : undefined,
      duration: durationMatch ? parseFloat(durationMatch[1]) : undefined,
      keyScale: keyMatch ? keyMatch[1] : undefined,
      timeSignature: timeMatch ? timeMatch[1] : undefined,
    };
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------------------
// Job status
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Job status (simplified — no more REST polling for progress)
// ---------------------------------------------------------------------------

export async function getJobStatus(jobId: string): Promise<JobStatus> {
  const job = activeJobs.get(jobId);

  if (!job) {
    return {
      status: 'failed',
      error: 'Job not found',
    };
  }

  if (job.status === 'succeeded' && job.result) {
    return {
      status: 'succeeded',
      result: job.result,
    };
  }

  if (job.status === 'failed') {
    return {
      status: 'failed',
      error: job.error || 'Generation failed',
    };
  }

  const elapsed = Math.floor((Date.now() - job.startTime) / 1000);

  if (job.status === 'queued') {
    return {
      status: job.status,
      queuePosition: job.queuePosition,
      etaSeconds: (job.queuePosition || 1) * 180,
    };
  }

  // Running — Gradio handles its own queue, we just report estimated time
  return {
    status: job.status,
    etaSeconds: Math.max(0, 180 - elapsed),
    progress: job.progress,
    stage: job.stage,
  };
}

// Get raw response for debugging
export function getJobRawResponse(jobId: string): unknown | null {
  const job = activeJobs.get(jobId);
  return job?.rawResponse || null;
}

// ---------------------------------------------------------------------------
// Audio helpers (unchanged)
// ---------------------------------------------------------------------------

/** Where the engine leaves its audio: the Studio folder (ACE-Step-1.5/gradio_outputs, temp/gradio…) and Gradio's temporary folder. */
function engineOutputRoots(): string[] {
  const roots = [path.resolve(ACESTEP_DIR, '..'), path.join(os.tmpdir(), 'gradio')];
  if (process.env.GRADIO_TEMP_DIR) roots.push(process.env.GRADIO_TEMP_DIR);
  return roots;
}

export async function getAudioStream(audioPath: string): Promise<Response> {
  if (audioPath.startsWith('http')) {
    return fetch(audioPath);
  }

  if (audioPath.startsWith('/audio/')) {
    // Never leave the audio folder ("/audio/../…").
    const localPath = localAudioFile(audioPath, AUDIO_DIR);
    if (!localPath) return new Response(null, { status: 404 });
    try {
      const buffer = await readFile(localPath);
      const ext = localPath.endsWith('.flac') ? 'flac' : 'mpeg';
      return new Response(buffer, {
        status: 200,
        headers: { 'Content-Type': `audio/${ext}` }
      });
    } catch (err) {
      console.error('Failed to read local audio file:', localPath, err);
      return new Response(null, { status: 404 });
    }
  }

  // Absolute path — try reading directly from disk (Gradio output files), but only from the folders the engine writes to.
  if (audioPath.startsWith('/')) {
    if (!isInsideAny(audioPath, engineOutputRoots())) {
      console.warn(`[audio] refused a path outside the engine folders: ${audioPath}`);
      return new Response(null, { status: 403 });
    }
    try {
      const buffer = await readFile(audioPath);
      const ext = audioPath.endsWith('.flac') ? 'flac' : audioPath.endsWith('.wav') ? 'wav' : 'mpeg';
      return new Response(buffer, {
        status: 200,
        headers: { 'Content-Type': `audio/${ext}` }
      });
    } catch {
      // Fall through to Gradio API
    }
  }

  return engineFetch(`/v1/audio?path=${encodeURIComponent(audioPath)}`);
}

export async function downloadAudio(remoteUrl: string, songId: string): Promise<string> {
  await mkdir(AUDIO_DIR, { recursive: true });

  const response = await getAudioStream(remoteUrl);
  if (!response.ok) {
    throw new Error(`Failed to download audio: ${response.status}`);
  }

  const buffer = await response.arrayBuffer();
  const ext = remoteUrl.includes('.flac') ? '.flac' : '.mp3';
  const filename = `${songId}${ext}`;
  const filepath = path.join(AUDIO_DIR, filename);

  await writeFile(filepath, Buffer.from(buffer));

  return `/audio/${filename}`;
}

export async function downloadAudioToBuffer(remoteUrl: string): Promise<{ buffer: Buffer; size: number }> {
  const response = await getAudioStream(remoteUrl);
  if (!response.ok) {
    throw new Error(`Failed to download audio: ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  return { buffer, size: buffer.length };
}

/** Takes a job out of the queue (nothing if it is no longer there) and renumbers the jobs behind it. */
function removeFromQueue(jobId: string): void {
  const index = jobQueue.indexOf(jobId);
  if (index === -1) return;
  jobQueue.splice(index, 1);
  jobQueue.forEach((id, i) => {
    const queuedJob = activeJobs.get(id);
    if (queuedJob) queuedJob.queuePosition = i + 1;
  });
}

export function cancelJob(jobId: string): boolean {
  removeFromQueue(jobId);

  const job = activeJobs.get(jobId);
  if (!job) return false;

  job.status = 'failed';
  job.error = 'Cancelled by user';
  return true;
}

export function cancelAllJobs(): number {
  let cancelled = 0;

  // Cancel all queued jobs
  while (jobQueue.length > 0) {
    const id = jobQueue.pop()!;
    const job = activeJobs.get(id);
    if (job && job.status === 'queued') {
      job.status = 'failed';
      job.error = 'Cancelled by user';
      cancelled++;
    }
  }

  // Mark running jobs as failed too, so the frontend stops polling; stopAllJobs stops the engine as well.
  for (const job of activeJobs.values()) {
    if (job.status === 'running') {
      job.status = 'failed';
      job.error = 'Cancelled by user';
      cancelled++;
    }
  }

  return cancelled;
}

/** Stops the song on the card at its next step. False when the engine did not take it. */
export async function interruptEngine(): Promise<boolean> {
  try {
    return (await engineFetch('/v1/cancel', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(3000),
    })).ok;
  } catch {
    return false;
  }
}

/** cancelJob, and the engine too when this song is the one on the card: it held it to the end, with the next one behind. */
export async function stopJob(jobId: string): Promise<boolean> {
  const onTheCard = activeJobs.get(jobId)?.status === 'running';
  const cancelled = cancelJob(jobId);
  if (onTheCard) await interruptEngine();
  return cancelled;
}

/** cancelAllJobs, and the engine too when a song is on the card. */
export async function stopAllJobs(): Promise<number> {
  const onTheCard = [...activeJobs.values()].some((job) => job.status === 'running');
  const cancelled = cancelAllJobs();
  if (onTheCard) await interruptEngine();
  return cancelled;
}

/** True while a generation is queued or running (the stop-on-close mechanism waits for it). */
export function hasUnfinishedGeneration(): boolean {
  for (const job of activeJobs.values()) if (job.status === 'queued' || job.status === 'running') return true;
  return false;
}

export function cleanupJob(jobId: string): void {
  activeJobs.delete(jobId);
}

/** Forgets the jobs that ended long ago. Never one that waits or is being made: a long queue, or a song on the processor, takes hours. */
export function cleanupOldJobs(maxAgeMs: number = 3600000): void {
  const now = Date.now();
  for (const [jobId, job] of activeJobs) {
    if (job.status === 'queued' || job.status === 'running') continue;
    if (now - (job.endedAt ??= now) > maxAgeMs) {
      activeJobs.delete(jobId);
    }
  }
}
