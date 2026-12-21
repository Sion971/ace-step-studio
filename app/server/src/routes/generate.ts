import { Router, Response } from 'express';
import { paramsWithSeed } from '../services/seed-info.js';
import multer from 'multer';
import path from 'path';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { pool } from '../db/pool.js';
import { generateUUID } from '../db/sqlite.js';
import { config } from '../config/index.js';
import { removeEngineCopy } from '../services/local-audio.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { blockWhileTraining } from '../middleware/training-busy.js';
import { wantsFavoriteStyle } from '../services/empty-style.js';
import { favoriteStyleText } from './saved-styles.js';
import { LISTED_DIT_MODELS, LISTED_LM_MODELS, downloadPlan, isDownloadableModel, isLmModel } from '../services/model-downloads.js';
import { modelDownloads, type DownloadEvent } from '../services/model-download-jobs.js';
import {
  generateMusicViaAPI,
  getJobStatus,
  discoverEndpoints,
  cleanupJob,
  cancelJob,
  cancelAllJobs,
  hasUnfinishedGeneration,
  downloadAudioToBuffer,
  resolvePythonPath,
} from '../services/acestep.js';
import { startupLmModel } from '../services/lm-startup.js';
import { initServiceFailed, isVaeVariant, readVaeChoice, saveVaeChoice } from '../services/vae-choice.js';
import { getStorageProvider } from '../services/storage/factory.js';
import { tagMp3Buffer, fetchCoverImage, updateMp3Cover } from '../services/id3-tagger.js';
import {
  startCoverGen,
  consumeCoverState,
  getCoverState,
  type CoverGate,
} from '../services/cover-jobs.js';

/**
 * Lets the AI cover use the GPU only when no audio generation is queued or running: the cover model shares the card with
 * the audio engine. Polls the job table; gives up (the default gradient stays) after half an hour.
 */
/**
 * True while the AI cover of a finished job is not yet saved on the song. The interface stops watching a job when its
 * audio is done, so it asks for this flag again and refreshes the list when it turns false (otherwise the cover only shows
 * after F5). The entry is consumed only AFTER the image is stored and the song updated — a 'ready' entry still counts.
 */
function isCoverPending(jobId: string): boolean {
  return getCoverState(jobId) !== undefined;
}

function makeCoverGate(jobId: string): CoverGate {
  return async () => {
    const deadline = Date.now() + 30 * 60_000;
    while (Date.now() < deadline) {
      const r = await pool.query(
        `SELECT COUNT(*) AS c FROM generation_jobs WHERE status IN ('pending', 'queued', 'running') AND id != ?`,
        [jobId],
      );
      if (Number(r.rows?.[0]?.c ?? 0) === 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    return false;
  };
}

import { readGpuStats } from '../services/gpu-stats.js';
import { hardwareCard, type GpuBackend } from '../services/hardware-mode.js';

// Le serveur tourne en ESM : `__dirname` n'existe pas. On le reconstruit
// depuis l'URL du module courant.
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

const router = Router();

// Auto-generate a song title from lyrics or style when none is provided
function autoTitle(params: { title?: string; lyrics?: string; instrumental?: boolean; style?: string; songDescription?: string }): string {
  if (params.title?.trim()) return params.title.trim();

  // Trim to max 2 phrases, cut at sentence end, max 50 chars
  function trimTitle(raw: string): string {
    // Strip parentheses wrappers like (Вою, спасу)
    let t = raw.replace(/^\((.+)\)$/, '$1').trim();
    // Cut at first sentence boundary (. ! ?) if present
    const sentenceEnd = t.search(/[.!?]\s/);
    if (sentenceEnd > 0 && sentenceEnd < 50) {
      t = t.slice(0, sentenceEnd + 1).trim();
    }
    // Cut at second comma
    const parts = t.split(',');
    if (parts.length > 2) {
      t = parts.slice(0, 2).join(',').trim();
    }
    // Cut at 50 chars on word boundary
    if (t.length > 50) {
      t = t.slice(0, 50).replace(/\s+\S*$/, '').trimEnd() + '…';
    }
    return t;
  }

  // Try first meaningful lyric line from chorus, then fallback to any section
  if (!params.instrumental && params.lyrics) {
    const lines = params.lyrics.split('\n');

    // Look for first text line after [Chorus] / [Припев] / [Hook]
    let inChorus = false;
    for (const line of lines) {
      const t = line.trim();
      if (/^\[(chorus|припев|hook)/i.test(t)) {
        inChorus = true;
        continue;
      }
      if (inChorus && t && !/^\[.*\]$/.test(t)) {
        return trimTitle(t);
      }
      if (inChorus && /^\[/.test(t)) {
        inChorus = false;
      }
    }

    // Fallback: first meaningful line from any section
    for (const line of lines) {
      const t = line.trim();
      if (t && !/^\[.*\]$/.test(t)) {
        return trimTitle(t);
      }
    }
  }

  // Fall back to style or description — max 2 phrases
  const source = params.style || params.songDescription || '';
  if (source) {
    return trimTitle(source);
  }

  return 'Untitled';
}

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB max
  fileFilter: (_req, file, cb) => {
    const allowedTypes = [
      'audio/mpeg',
      'audio/mp3', // Alternative MIME type for MP3
      'audio/mpeg3',
      'audio/x-mpeg-3',
      'audio/wav',
      'audio/x-wav',
      'audio/flac',
      'audio/x-flac',
      'audio/mp4',
      'audio/x-m4a',
      'audio/aac',
      'audio/ogg',
      'audio/webm',
      'video/mp4',
    ];

    // Also check file extension as fallback
    const allowedExtensions = ['.mp3', '.wav', '.flac', '.m4a', '.mp4', '.aac', '.ogg', '.webm', '.opus'];
    const fileExt = file.originalname.toLowerCase().match(/\.[^.]+$/)?.[0];

    if (allowedTypes.includes(file.mimetype) || (fileExt && allowedExtensions.includes(fileExt))) {
      cb(null, true);
    } else {
      cb(new Error(`Invalid file type. Only common audio formats are allowed. Received: ${file.mimetype} (${file.originalname})`));
    }
  }
});

interface GenerateBody {
  // Mode
  customMode: boolean;

  // Simple Mode
  songDescription?: string;
  /** ACE-Step text prompt — alias of lyrics for custom mode. */
  prompt?: string;

  // Custom Mode
  lyrics: string;
  style: string;
  title: string;

  // Common
  instrumental: boolean;
  vocalLanguage?: string;
  /** Not sent to the engine (it is in the style): kept with the song so Reuse sets the selector back. */
  vocalGender?: 'male' | 'female';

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
  mixWithSource?: boolean;
  mixStemLevel?: number;
  isFormatCaption?: boolean;

  // v1.5 XL parameters
  coverNoiseStrength?: number;
  samplerMode?: string;
  schedulerType?: string;
  velocityNormThreshold?: number;
  velocityEmaFactor?: number;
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

  // DCW / Retake / FlowEdit / lora — mirrored from frontend GenerationParams
  dcwEnabled?: boolean;
  dcwMode?: 'low' | 'high' | 'double' | 'pix';
  dcwScaler?: number;
  dcwHighScaler?: number;
  dcwWavelet?: string;
  retakeSeed?: number;
  retakeVariance?: number;
  flowEditMorph?: boolean;
  flowEditSourceCaption?: string;
  flowEditSourceLyrics?: string;
  flowEditNMin?: number;
  flowEditNMax?: number;
  flowEditNAvg?: number;
  loraLoaded?: boolean;
  /** The workspace open when the song was asked for: its songs go into it (services/workspace-file.ts). */
  workspaceId?: string;

  // OpenRouter
  openrouterModel?: string;

  // Local AI cover (SDXL Turbo, see services/ai-cover.ts). When `ai` is true, once the audio is done the server makes a
  // cover from `prompt`, saves it under /audio/{userId}/covers/{songId} and writes that path into songs.cover_url.
  // Without it the song keeps the default gradient (cover_url stays NULL).
  cover?: {
    ai: boolean;
    seedMode?: 'song' | 'random';
    prompt?: string;
  };
}

router.post('/upload-audio', authMiddleware, (req: AuthenticatedRequest, res: Response, next: Function) => {
  audioUpload.single('audio')(req, res, (err: any) => {
    if (err) {
      res.status(400).json({ error: err.message || 'Invalid file upload' });
      return;
    }
    next();
  });
}, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Audio file is required' });
      return;
    }

    const storage = getStorageProvider();
    const decodedName = Buffer.from(req.file.originalname || '', 'latin1').toString('utf8');
    const extFromName = path.extname(decodedName).toLowerCase();
    const extFromType = (() => {
      switch (req.file.mimetype) {
        case 'audio/mpeg':
          return '.mp3';
        case 'audio/wav':
        case 'audio/x-wav':
          return '.wav';
        case 'audio/flac':
        case 'audio/x-flac':
          return '.flac';
        case 'audio/ogg':
          return '.ogg';
        case 'audio/mp4':
        case 'audio/x-m4a':
        case 'audio/aac':
          return '.m4a';
        case 'audio/webm':
          return '.webm';
        case 'video/mp4':
          return '.mp4';
        default:
          return '';
      }
    })();
    const ext = extFromName || extFromType || '.audio';
    const key = `references/${req.user!.id}/${Date.now()}-${generateUUID()}${ext}`;
    const storedKey = await storage.upload(key, req.file.buffer, req.file.mimetype);
    const publicUrl = storage.getPublicUrl(storedKey);

    res.json({ url: publicUrl, key: storedKey });
  } catch (error) {
    console.error('Upload reference audio error:', error);
    res.status(500).json({ error: 'Failed to upload audio' });
  }
});

router.post('/', authMiddleware, blockWhileTraining, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      customMode,
      songDescription,
      // `prompt` is the ACE-Step text prompt — frontend sends it for custom mode
      // (alias of lyrics). Was being silently dropped before.
      prompt,
      lyrics,
      style,
      title,
      instrumental,
      vocalLanguage,
      vocalGender,
      duration,
      bpm,
      keyScale,
      timeSignature,
      inferenceSteps,
      guidanceScale,
      batchSize,
      randomSeed,
      seed,
      thinking,
      enhance,
      audioFormat,
      inferMethod,
      shift,
      lmTemperature,
      lmCfgScale,
      lmTopK,
      lmTopP,
      lmNegativePrompt,
      lmBackend,
      lmModel,
      referenceAudioUrl,
      sourceAudioUrl,
      referenceAudioTitle,
      sourceAudioTitle,
      audioCodes,
      repaintingStart,
      repaintingEnd,
      instruction,
      audioCoverStrength,
      taskType,
      useAdg,
      cfgIntervalStart,
      cfgIntervalEnd,
      customTimesteps,
      useCotMetas,
      useCotCaption,
      useCotLanguage,
      autogen,
      constrainedDecodingDebug,
      allowLmBatch,
      getScores,
      getLrc,
      scoreScale,
      lmBatchChunkSize,
      trackName,
      completeTrackClasses,
      mixWithSource,
      mixStemLevel,
      isFormatCaption,
      coverNoiseStrength,
      samplerMode,
      schedulerType,
      velocityNormThreshold,
      velocityEmaFactor,
      mp3Bitrate,
      mp3SampleRate,
      enableNormalization,
      normalizationDb,
      fadeInDuration,
      fadeOutDuration,
      latentShift,
      latentRescale,
      repaintMode,
      repaintStrength,
      ditModel,
      openrouterModel,
      cover,
      // DCW / Retake / FlowEdit / lora — frontend has been forwarding these
      // for a while, but the backend destructure was dropping them silently
      // on the floor. Added so the persisted `params` blob actually mirrors
      // what the user submitted (used by reuse-as-template, audit trails).
      dcwEnabled,
      dcwMode,
      dcwScaler,
      dcwHighScaler,
      dcwWavelet,
      retakeSeed,
      retakeVariance,
      flowEditMorph,
      flowEditSourceCaption,
      flowEditSourceLyrics,
      flowEditNMin,
      flowEditNMax,
      flowEditNAvg,
      loraLoaded,
      workspaceId,
    } = req.body as GenerateBody;

    if (!customMode && !songDescription) {
      res.status(400).json({ error: 'Song description required for simple mode' });
      return;
    }

    if (customMode && !style && !lyrics && !referenceAudioUrl) {
      res.status(400).json({ error: 'Style, lyrics, or reference audio required for custom mode' });
      return;
    }

    const params = {
      customMode,
      songDescription,
      prompt,
      lyrics,
      style,
      title,
      instrumental,
      vocalLanguage,
      vocalGender,
      duration,
      bpm,
      keyScale,
      timeSignature,
      inferenceSteps,
      guidanceScale,
      batchSize,
      randomSeed,
      seed,
      thinking,
      enhance,
      audioFormat,
      inferMethod,
      shift,
      lmTemperature,
      lmCfgScale,
      lmTopK,
      lmTopP,
      lmNegativePrompt,
      lmBackend,
      lmModel,
      referenceAudioUrl,
      sourceAudioUrl,
      referenceAudioTitle,
      sourceAudioTitle,
      audioCodes,
      repaintingStart,
      repaintingEnd,
      instruction,
      audioCoverStrength,
      taskType,
      useAdg,
      cfgIntervalStart,
      cfgIntervalEnd,
      customTimesteps,
      useCotMetas,
      useCotCaption,
      useCotLanguage,
      autogen,
      constrainedDecodingDebug,
      allowLmBatch,
      getScores,
      getLrc,
      scoreScale,
      lmBatchChunkSize,
      trackName,
      completeTrackClasses,
      mixWithSource,
      mixStemLevel,
      isFormatCaption,
      coverNoiseStrength,
      samplerMode,
      schedulerType,
      velocityNormThreshold,
      velocityEmaFactor,
      mp3Bitrate,
      mp3SampleRate,
      enableNormalization,
      normalizationDb,
      fadeInDuration,
      fadeOutDuration,
      latentShift,
      latentRescale,
      repaintMode,
      repaintStrength,
      ditModel,
      openrouterModel,
      cover,
      // mirror to persisted params blob
      dcwEnabled,
      dcwMode,
      dcwScaler,
      dcwHighScaler,
      dcwWavelet,
      retakeSeed,
      retakeVariance,
      flowEditMorph,
      flowEditSourceCaption,
      flowEditSourceLyrics,
      flowEditNMin,
      flowEditNMax,
      flowEditNAvg,
      loraLoaded,
      workspaceId: typeof workspaceId === 'string' && workspaceId ? workspaceId : undefined,
    };

    // Style box left empty, no language model to write the description, no track task: the user's favorite style
    // (the star in "My styles") rather than the "pop music" the engine call would fall back to. Written into the
    // params, so the song keeps the style it was really made with.
    if (wantsFavoriteStyle(params)) {
      const favorite = await favoriteStyleText(req.user!.id);
      if (favorite) {
        params.style = favorite;
        console.log('[Generate] Style empty: the favorite style is used');
      }
    }

    // Create job record in database
    const localJobId = generateUUID();
    await pool.query(
      `INSERT INTO generation_jobs (id, user_id, status, params, created_at, updated_at)
       VALUES (?, ?, 'queued', ?, datetime('now'), datetime('now'))`,
      [localJobId, req.user!.id, JSON.stringify(params)]
    );

    // NOTE: cover-gen is NOT kicked off here. It starts in the status poller, once the audio of THIS jobId has succeeded:
    // the cover model shares the GPU with the audio engine, so it must never run while a generation is in progress.

    // Generation params logged

    // Start generation
    const { jobId: hfJobId } = await generateMusicViaAPI(params);

    // Update job with ACE-Step task ID
    await pool.query(
      `UPDATE generation_jobs SET acestep_task_id = ?, status = 'running', updated_at = datetime('now') WHERE id = ?`,
      [hfJobId, localJobId]
    );

    res.json({
      jobId: localJobId,
      status: 'queued',
      queuePosition: 1,
    });
  } catch (error) {
    console.error('Generate error:', error);
    res.status(500).json({ error: (error as Error).message || 'Generation failed' });
  }
});

router.get('/status/:jobId', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const jobResult = await pool.query(
      `SELECT id, user_id, acestep_task_id, status, params, result, error, created_at
       FROM generation_jobs
       WHERE id = ?`,
      [req.params.jobId]
    );

    if (jobResult.rows.length === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const job = jobResult.rows[0];

    if (job.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    // If job is still running, check ACE-Step status
    if (['pending', 'queued', 'running'].includes(job.status) && job.acestep_task_id) {
      try {
        const aceStatus = await getJobStatus(job.acestep_task_id);

        if (aceStatus.status !== job.status) {
          // Use optimistic lock: only update if status hasn't changed (prevents duplicate song creation)
          let updateQuery = `UPDATE generation_jobs SET status = ?, updated_at = datetime('now')`;
          const updateParams: unknown[] = [aceStatus.status];

          if (aceStatus.status === 'succeeded' && aceStatus.result) {
            updateQuery += `, result = ?`;
            updateParams.push(JSON.stringify(aceStatus.result));
          } else if (aceStatus.status === 'failed' && aceStatus.error) {
            updateQuery += `, error = ?`;
            updateParams.push(aceStatus.error);
            // Audio gen failed (CUDA OOM, timeout, model error). The cover-jobs
            // entry never gets consumed by the success-path attachCover, so
            // drop it here to prevent a Map leak per failed job.
            consumeCoverState(req.params.jobId);
          }

          updateQuery += ` WHERE id = ? AND status = ?`;
          updateParams.push(req.params.jobId, job.status);

          const updateResult = await pool.query(updateQuery, updateParams);
          const wasUpdated = updateResult.rowCount > 0;

          // If succeeded AND we were the first to update (optimistic lock), create song records
          if (aceStatus.status === 'succeeded' && aceStatus.result && wasUpdated) {
            const params = typeof job.params === 'string' ? JSON.parse(job.params) : job.params;
            const audioUrls = aceStatus.result.audioUrls.filter((url: string) => {
              const lower = url.toLowerCase();
              return lower.endsWith('.mp3') || lower.endsWith('.flac') || lower.endsWith('.wav');
            });
            const localPaths: string[] = [];
            const insertedSongIds: string[] = [];
            const storage = getStorageProvider();

            for (let i = 0; i < audioUrls.length; i++) {
              const audioUrl = audioUrls[i];
              // Lego / Complete with a mix: first the new track alone (stemCount of them), then the mixes.
              const stemCount: number = aceStatus.result.stemCount ?? 0;
              const hasMix = stemCount > 0 && audioUrls.length > stemCount;
              const variationSuffix = hasMix
                ? ` (${i < stemCount ? 'stem' : 'mix'}${stemCount > 1 ? ` v${(i % stemCount) + 1}` : ''})`
                : (audioUrls.length > 1 ? ` (v${i + 1})` : '');
              const songTitle = autoTitle(params) + variationSuffix;

              const songId = generateUUID();

              try {
                let { buffer } = await downloadAudioToBuffer(audioUrl);
                const ext = audioUrl.includes('.flac') ? '.flac' : '.mp3';

                // Tag MP3 with ID3 metadata (title, artist, default gradient cover, lyrics).
                // We DO NOT block the audio-gen flow on the AI cover: it can take a while (model load) and would freeze
                // the UI's create button. Instead:
                //   1. Embed the default gradient (drawn locally, instant) in the ID3 tag.
                //   2. After INSERT, if the AI cover is on, make it in the background and UPDATE songs.cover_url when
                //      ready (the ID3 cover is replaced by it too).
                if (ext === '.mp3') {
                  try {
                    const fastCover = await fetchCoverImage(songId);
                    buffer = tagMp3Buffer(buffer, {
                      title: songTitle,
                      artist: req.user!.username || 'ACE-Step Studio',
                      genre: params.style?.split(',')[0]?.trim(),
                      lyrics: params.instrumental ? undefined : params.lyrics,
                      bpm: aceStatus.result.bpm || params.bpm,
                      coverBuffer: fastCover?.buffer,
                      coverMimeType: fastCover?.mimeType,
                    });
                  } catch (tagErr) {
                    console.warn('ID3 tagging failed, saving without tags:', tagErr);
                  }
                }
                // cover_url is filled later by the background AI cover job
                // (see "BACKGROUND COVER GEN" below). For now insert NULL.
                const savedCoverUrl: string | null = null;

                const storageKey = `${req.user!.id}/${songId}${ext}`;
                await storage.upload(storageKey, buffer, `audio/${ext.slice(1)}`);
                const storedPath = storage.getPublicUrl(storageKey);

                // Get LRC for this specific audio track (by index)
                const trackLrc = aceStatus.result.lrcData?.[i] || null;

                await pool.query(
                  `INSERT INTO songs (id, user_id, title, lyrics, style, caption, audio_url,
                                      duration, bpm, key_scale, time_signature, tags, is_public, generation_params,
                                      dit_model, lm_model, lm_backend, generation_time, lrc_content, openrouter_model, cover_url, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
                  [
                    songId,
                    req.user!.id,
                    songTitle,
                    params.instrumental ? '[Instrumental]' : params.lyrics,
                    params.style,
                    params.style,
                    storedPath,
                    aceStatus.result.duration && aceStatus.result.duration > 0 ? aceStatus.result.duration : (params.duration && params.duration > 0 ? params.duration : 0),
                    aceStatus.result.bpm || params.bpm,
                    aceStatus.result.keyScale || params.keyScale,
                    aceStatus.result.timeSignature || params.timeSignature,
                    JSON.stringify([]),
                    JSON.stringify(paramsWithSeed(params, aceStatus.result.seeds, i)),
                    activeLoadedModel || params.ditModel || null,
                    activeLmModel || params.lmModel || null,
                    activeLmBackend || params.lmBackend || null,
                    aceStatus.result.generationTime || null,
                    trackLrc,
                    params.openrouterModel || null,
                    savedCoverUrl,
                  ]
                );

                localPaths.push(storedPath);
                insertedSongIds.push(songId);
                // The song is stored under the user's folder: the engine's temporary copy at the root of the audio folder
                // is never read again (it piled up, one per song and per rejected variation).
                await removeEngineCopy(audioUrl, config.storage.audioDir);
              } catch (downloadError) {
                console.error(`Failed to download audio ${i + 1}:`, downloadError);
                // Still create song record with remote URL.
                // Fallback path: we don't have a local MP3 to tag, so cover_url
                // stays NULL — UI shows the seeded gradient.
                const trackLrcFallback = aceStatus.result.lrcData?.[i] || null;
                await pool.query(
                  `INSERT INTO songs (id, user_id, title, lyrics, style, caption, audio_url,
                                      duration, bpm, key_scale, time_signature, tags, is_public, generation_params,
                                      dit_model, lm_model, lm_backend, generation_time, lrc_content, openrouter_model, cover_url, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
                  [
                    songId,
                    req.user!.id,
                    songTitle,
                    params.instrumental ? '[Instrumental]' : params.lyrics,
                    params.style,
                    params.style,
                    audioUrl,
                    aceStatus.result.duration && aceStatus.result.duration > 0 ? aceStatus.result.duration : (params.duration && params.duration > 0 ? params.duration : 0),
                    aceStatus.result.bpm || params.bpm,
                    aceStatus.result.keyScale || params.keyScale,
                    aceStatus.result.timeSignature || params.timeSignature,
                    JSON.stringify([]),
                    JSON.stringify(paramsWithSeed(params, aceStatus.result.seeds, i)),
                    activeLoadedModel || params.ditModel || null,
                    activeLmModel || params.lmModel || null,
                    activeLmBackend || params.lmBackend || null,
                    aceStatus.result.generationTime || null,
                    trackLrcFallback,
                    params.openrouterModel || null,
                    null,
                  ]
                );
                localPaths.push(audioUrl);
                // Track even fallback songs so the cover-attach loop can
                // UPDATE their cover_url when the AI cover finishes
                // (downloads can fail but the song row exists with the
                // remote MP3 URL — covers still apply).
                insertedSongIds.push(songId);
              }
            }

            aceStatus.result.audioUrls = localPaths;
            cleanupJob(job.acestep_task_id);

            // Made while a workspace was open: the songs go into it, not into "My workspace".
            if (params?.workspaceId && insertedSongIds.length) {
              try {
                const { fileSongsInWorkspace } = await import('../services/workspace-file.js');
                await fileSongsInWorkspace(req.user!.id, params.workspaceId, insertedSongIds);
              } catch (error) {
                console.warn('[Generate] songs not filed in their workspace:', error);
              }
            }

            // Local AI cover — only when the interface asked for it. Pure fire-and-forget: the status response goes
            // out immediately, and cover_url is UPDATEd whenever the background generation finishes, however long it
            // takes. This guarantees audio-gen flow + the bulk queue NEVER wait on image gen.
            const coverCfg = params?.cover;
            if (insertedSongIds.length > 0 && coverCfg?.ai && !getCoverState(req.params.jobId)) {
              startCoverGen(
                req.params.jobId,
                { prompt: coverCfg.prompt ?? '', seedMode: coverCfg.seedMode ?? 'song' },
                makeCoverGate(req.params.jobId),
              );
            }
            const coverEntry = getCoverState(req.params.jobId);
            if (insertedSongIds.length > 0 && coverEntry) {
              const userId = req.user!.id;
              const songIds = [...insertedSongIds];
              const jobId = req.params.jobId;

              const attachCover = async (cover: { buffer: Buffer; mimeType: 'image/jpeg' | 'image/png' }) => {
                const coverExt = cover.mimeType === 'image/png' ? '.png' : '.jpg';
                for (const sid of songIds) {
                  try {
                    const coverKey = `${userId}/covers/${sid}${coverExt}`;
                    await storage.upload(coverKey, cover.buffer, cover.mimeType);
                    const url = storage.getPublicUrl(coverKey);
                    // `WHERE cover_url IS NULL` — guard against the race where
                    // the user opened the manual CoverRegenModal mid-generation
                    // and saved their pick before the auto-pipeline Promise
                    // resolved. The auto-pipeline must NOT overwrite a cover
                    // the user explicitly chose. (Manual save is the intent;
                    // auto fill is best-effort default.)
                    const updateResult = await pool.query('UPDATE songs SET cover_url = ?, updated_at = datetime(\'now\') WHERE id = ? AND cover_url IS NULL', [url, sid]);

                    // Also re-embed the new cover into the MP3's ID3 frame —
                    // without this the downloaded MP3 keeps showing the
                    // initial gradient thumbnail forever, even though
                    // songs.cover_url already points at the AI image. Skipped if (a) the manual modal
                    // already won the cover_url race (rowCount=0), (b) audio
                    // is remote-hosted, or (c) the storage provider has no
                    // read() method — best-effort, never breaks audio gen.
                    if (updateResult.rowCount > 0) {
                      try {
                        const audioRow = await pool.query(`SELECT audio_url FROM songs WHERE id = ?`, [sid]);
                        const audioUrl: string | null = audioRow.rows?.[0]?.audio_url || null;
                        if (audioUrl && audioUrl.startsWith('/audio/') && audioUrl.toLowerCase().endsWith('.mp3') && typeof storage.read === 'function') {
                          const audioKey = audioUrl.replace('/audio/', '');
                          const mp3Buffer: Buffer = await storage.read(audioKey);
                          const retagged = updateMp3Cover(mp3Buffer, cover.buffer, cover.mimeType);
                          await storage.upload(audioKey, retagged, 'audio/mpeg');
                        }
                      } catch (id3Err) {
                        console.warn(`[cover] ID3 re-embed failed for song ${sid}:`, id3Err);
                      }
                    }
                  } catch (e) {
                    console.warn(`[cover] attach failed for song ${sid}:`, e);
                  }
                }
              };

              if (coverEntry.state === 'ready') {
                // Already done by the time audio finished — schedule to a
                // microtask so we still don't add latency to this response.
                Promise.resolve()
                  .then(() => attachCover(coverEntry))
                  .finally(() => consumeCoverState(jobId));
              } else if (coverEntry.state === 'pending') {
                coverEntry.promise
                  .then((result) => { if (result.state === 'ready') return attachCover(result); })
                  .catch((e) => console.warn(`[cover] background attach failed for job ${jobId}:`, e))
                  .finally(() => consumeCoverState(jobId));
              } else {
                consumeCoverState(jobId);
              }
            }
          }
        }

        res.json({
          jobId: req.params.jobId,
          status: aceStatus.status,
          queuePosition: aceStatus.queuePosition,
          etaSeconds: aceStatus.etaSeconds,
          progress: aceStatus.progress,
          stage: aceStatus.stage,
          result: aceStatus.result,
          error: aceStatus.error,
          coverPending: isCoverPending(req.params.jobId),
        });
        return;
      } catch (aceError) {
        console.error('ACE-Step status check error:', aceError);
      }
    }

    // Return stored status
    res.json({
      jobId: req.params.jobId,
      status: job.status,
      progress: undefined,
      stage: undefined,
      result: job.result && typeof job.result === 'string' ? JSON.parse(job.result) : job.result,
      error: job.error,
      coverPending: isCoverPending(req.params.jobId),
    });
  } catch (error) {
    console.error('Status check error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/generate/cancel/:jobId — Cancel a single job
router.post('/cancel/:jobId', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { jobId } = req.params;

    // Cancel in the acestep queue
    const cancelled = cancelJob(jobId);

    // Drop any in-flight cover-gen entry — without this the entry stays in the
    // map forever (memory leak) and a stale Promise.then() may still write a
    // cover_url for a song row that is now in `failed` state (or never INSERTed).
    consumeCoverState(jobId);

    // Also update DB status
    await pool.query(
      `UPDATE generation_jobs SET status = 'failed', error = 'Cancelled by user', updated_at = datetime('now')
       WHERE id = ? AND user_id = ? AND status IN ('queued', 'running', 'pending')`,
      [jobId, req.user!.id]
    );

    res.json({ cancelled });
  } catch (error) {
    console.error('Cancel error:', error);
    res.status(500).json({ error: 'Failed to cancel' });
  }
});

// POST /api/generate/cancel-all — Cancel all queued and running jobs for the user
router.post('/cancel-all', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    // Cancel all in the acestep queue
    const count = cancelAllJobs();

    // Drop in-flight cover-gen entries for this user's jobs so we don't leak
    // map slots. Read pending/running jobs first so we know which keys to drop.
    const inFlight = await pool.query(
      `SELECT id FROM generation_jobs
       WHERE user_id = ? AND status IN ('queued', 'running', 'pending')`,
      [req.user!.id]
    );
    for (const row of inFlight.rows) consumeCoverState(row.id);

    // Also update DB
    const result = await pool.query(
      `UPDATE generation_jobs SET status = 'failed', error = 'Cancelled by user', updated_at = datetime('now')
       WHERE user_id = ? AND status IN ('queued', 'running', 'pending')`,
      [req.user!.id]
    );

    res.json({ cancelled: count || result.rowCount || 0 });
  } catch (error) {
    console.error('Cancel all error:', error);
    res.status(500).json({ error: 'Failed to cancel' });
  }
});

// POST /api/generate/reset — Hard reset: cancel + interrupt Gradio DiT diffusion
router.post('/reset', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    // 1. Cancel all queued jobs. Asked BEFORE they are marked failed: the engine's cancel flag must only be armed when a
    // generation is really there to stop. Armed with none running (a cancel during the LM draft), it stayed set and killed
    // the NEXT generation at its first step.
    const somethingToInterrupt = hasUnfinishedGeneration();
    cancelAllJobs();

    // Drop in-flight cover-gen entries (same reason as /cancel-all)
    const inFlight = await pool.query(
      `SELECT id FROM generation_jobs
       WHERE user_id = ? AND status IN ('queued', 'running', 'pending')`,
      [req.user!.id]
    );
    for (const row of inFlight.rows) consumeCoverState(row.id);

    // 2. Update DB
    await pool.query(
      `UPDATE generation_jobs SET status = 'failed', error = 'Reset by user', updated_at = datetime('now')
       WHERE user_id = ? AND status IN ('queued', 'running', 'pending')`,
      [req.user!.id]
    );

    // 3. Send cancel to Gradio to interrupt DiT diffusion loop
    let gradioCancel = false;
    if (somethingToInterrupt) {
      try {
        const r = await fetch(`${config.acestep.apiUrl}/v1/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(3000),
        });
        if (r.ok) gradioCancel = true;
      } catch {}
    }

    console.log(`[Reset] ${somethingToInterrupt ? (gradioCancel ? 'engine interrupted (/v1/cancel sent)' : 'engine did not answer /v1/cancel') : 'no generation running, engine not touched'}`);
    res.json({ reset: true, gradioCancel });
  } catch (error) {
    console.error('Reset error:', error);
    res.status(500).json({ error: 'Failed to reset' });
  }
});

router.get('/history', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT id, acestep_task_id, status, params, result, error, created_at
       FROM generation_jobs
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user!.id]
    );

    res.json({ jobs: result.rows });
  } catch (error) {
    console.error('Get history error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/endpoints', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const endpoints = await discoverEndpoints();
    res.json({ endpoints });
  } catch (error) {
    console.error('Discover endpoints error:', error);
    res.status(500).json({ error: 'Failed to discover endpoints' });
  }
});

// Model loading status (real-time) - initialized after activeLoadedModel
let modelLoadingStatus: { state: string; model: string; progress?: string } = {
  state: 'ready',
  model: 'acestep-v15-xl-turbo-bf16',
};

// Longest duration the engine accepts for this machine (it depends on the GPU's memory, and on the language model).
// The interface asks for it before it lets the duration slider go up; 503 while the engine has not printed it yet.
router.get('/limits', async (_req, res: Response) => {
  const { pipelineManager } = await import('../services/pipeline-manager.js');
  const limits = pipelineManager.getLimits();
  if (!limits) {
    res.status(503).json({ error: 'The engine has not reported its limits yet' });
    return;
  }
  res.json({ max_duration_with_lm: limits.withLm, max_duration_without_lm: limits.withoutLm });
});

router.get('/model-status', async (_req, res: Response) => {
  // Check real Gradio health (includes LM info)
  let gradioAlive = false;
  try {
    const r = await fetch(`${config.acestep.apiUrl}/health`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) {
      gradioAlive = true;
      const health = await r.json() as any;
      const data = health?.data || health;
      // Sync model info from Gradio on every poll
      if (data.dit_model) activeLoadedModel = data.dit_model;
      if (data.lm_model) activeLmModel = data.lm_model;
      if (data.lm_backend) activeLmBackend = data.lm_backend;
      // VRAM optimization flags
      if (data.offload_to_cpu !== undefined) activeOffloadToCpu = data.offload_to_cpu;
      if (data.chunked_ffn !== undefined) activeChunkedFfn = data.chunked_ffn;
      if (data.pinned_memory !== undefined) activePinnedMemory = data.pinned_memory;
    }
  } catch {}

  res.json({
    ...modelLoadingStatus,
    connected: gradioAlive,
    activeModel: activeLoadedModel,
    activeLmModel,
    activeLmBackend,
    activeVae: readVaeChoice(),
    offloadToCpu: activeOffloadToCpu,
    chunkedFfn: activeChunkedFfn,
    pinnedMemory: activePinnedMemory,
  });
});

// GPU/System info endpoint - uses nvidia-smi for real data (cached 2s)
let systemInfoCache: { data: any; ts: number } = { data: null, ts: 0 };
// Sans nvidia-smi (CPU, AMD, Intel), on ne le relance qu'une fois par minute, sans afficher l'erreur de cmd.
let nvidiaSmiRetryAt = 0;
router.get('/system-info', async (_req, res: Response) => {
  const now = Date.now();
  if (systemInfoCache.data && now - systemInfoCache.ts < 2000) {
    res.json(systemInfoCache.data);
    return;
  }

  const os = await import('os');

  let gpu = 'N/A', vram_total = 0, vram_used = 0, gpu_util = 0, gpu_temp = 0;
  let gpu_backend: GpuBackend | undefined;

  try {
    if (now < nvidiaSmiRetryAt) throw new Error('nvidia-smi indisponible');
    ({ gpu, vram_total, vram_used, gpu_util, gpu_temp } = await readGpuStats());
    gpu_backend = 'cuda';
  } catch {
    if (now >= nvidiaSmiRetryAt) nvidiaSmiRetryAt = now + 60_000;
    // AMD or Intel card: no live readings, but its name and memory from the install's profile.
    const card = hardwareCard();
    gpu_backend = card?.backend;
    if (card && (card.backend === 'rocm' || card.backend === 'xpu')) {
      if (card.name) gpu = card.name;
      if (card.vramGb) vram_total = card.vramGb;
    }
  }

  const totalMem = Math.round(os.totalmem() / 1024 / 1024 / 1024 * 10) / 10;
  const freeMem = Math.round(os.freemem() / 1024 / 1024 / 1024 * 10) / 10;
  const usedMem = Math.round((totalMem - freeMem) * 10) / 10;
  const cpus = os.cpus();
  const cpuCount = cpus.length;
  const cpuLoad = cpus.reduce((sum, cpu) => {
    const total = Object.values(cpu.times).reduce((a, b) => a + b, 0);
    return sum + (1 - cpu.times.idle / total);
  }, 0) / cpuCount * 100;

  const data = {
    gpu, vram_total, vram_used, gpu_util, gpu_temp, gpu_backend,
    ram_total: totalMem, ram_used: usedMem,
    cpu_cores: cpuCount, cpu_util: Math.round(cpuLoad),
  };
  systemInfoCache = { data, ts: now };
  res.json(data);
});

// Hot-swap model via Gradio /v1/init API (no process restart)
const DEFAULT_MODEL = process.env.DEFAULT_MODEL || 'acestep-v15-xl-turbo-bf16';
let activeLoadedModel: string = DEFAULT_MODEL;
// The engine's /health does not report its LM (its handler never records the name), so this is what the app shows until a
// switch: it must be the LM the launcher started the engine with, not a hard-coded 0.6B (the panel said 0.6B with the 1.7B loaded).
let activeLmModel: string = process.env.INIT_LLM === 'false' ? '' : startupLmModel();
let activeLmBackend: string = process.env.INIT_LLM === 'false' ? '' : 'pt';
let activeOffloadToCpu: boolean = false;
let activeChunkedFfn: number = 2;
let activePinnedMemory: boolean = false;

// Reset model state when pipeline restarts after crash
// Only reset variables — do NOT call resetGradioClient or switch-model here,
// Gradio isn't ready yet. The next health poll will reconnect automatically.
import('../services/pipeline-manager.js').then(({ pipelineManager }) => {
  pipelineManager.onRestart(() => {
    console.log('[Model] Pipeline restarted — resetting model state to defaults');
    activeLoadedModel = DEFAULT_MODEL;
    activeLmModel = process.env.INIT_LLM === 'false' ? '' : startupLmModel();
    activeLmBackend = process.env.INIT_LLM === 'false' ? '' : 'pt';
    modelLoadingStatus = { state: 'idle', model: '' };
    generationInProgress = false;
  });
}).catch(() => {});

// Generation lock — prevents switch-model during active generation
let generationInProgress = false;
export function setGenerationInProgress(v: boolean) { generationInProgress = v; }

// Expose le modele reellement actif, suivi de facon fiable cote serveur —
// contrairement au composant Gradio "Main Model Path" (/config, id 46),
// qui reste bloque sur la valeur de demarrage et ne reflete jamais un
// changement de modele fait en cours de route (confirme en pratique).
// Toute autre route rappelant init_service_wrapper doit passer CETTE
// valeur explicitement en override, plutot que de faire confiance a la
// preservation automatique de /config pour ce champ precis.
export function getActiveLoadedModel(): string { return activeLoadedModel; }

router.post('/switch-model', authMiddleware, blockWhileTraining, async (req: AuthenticatedRequest, res: Response) => {
  const { model, lmModel, lmBackend, vae } = req.body;
  if (!model) {
    res.status(400).json({ error: 'model required' });
    return;
  }
  if (vae !== undefined && !isVaeVariant(vae)) {
    res.status(400).json({ error: `Unknown VAE: ${String(vae)}` });
    return;
  }
  // The VAE goes with every switch: the requested one, or the one kept, so a DiT, LM or LoRA switch never puts it back.
  const wantedVae = vae ?? readVaeChoice();

  const { resetGradioClient, callInitServiceWrapper, MAIN_MODEL_PATH_COMPONENT_ID } = await import('../services/gradio-client.js');
  const { pipelineManager } = await import('../services/pipeline-manager.js');

  // Wait for active generation to finish before switching model
  // CUDA graph capture during generation = instant crash
  if (generationInProgress) {
    console.log('[Model] Waiting for active generation to finish before switching...');
    const maxWait = 600_000; // 10 min max
    const start = Date.now();
    while (generationInProgress && Date.now() - start < maxWait) {
      await new Promise(r => setTimeout(r, 500));
    }
    if (generationInProgress) {
      res.status(503).json({ error: 'Generation still in progress after timeout' });
      return;
    }
    console.log('[Model] Generation finished, proceeding with switch');
  }

  // Pause health checks during model switch to prevent zombie kill
  pipelineManager.pauseHealthCheck();
  // Generations sent meanwhile wait for the new model (services/model-switch.ts).
  const { beginModelSwitch } = await import('../services/model-switch.js');
  const endModelSwitch = beginModelSwitch();

  // Check if DiT is actually changing
  const ditBasename = (n: string) => n.replace(/^.*\//, '').replace(/[\\/]+$/, '');
  const ditChanging = ditBasename(model) !== ditBasename(activeLoadedModel);

  if (ditChanging) {
    modelLoadingStatus = { state: 'unloading', model: activeLoadedModel };
    console.log(`[Model] Unloading current DiT: ${activeLoadedModel}`);
    await new Promise(r => setTimeout(r, 500));
  }

  modelLoadingStatus = { state: 'loading', model };
  if (ditChanging) {
    console.log(`[Model] Switching DiT to: ${model}${lmModel ? `, LM to: ${lmModel}` : ''}`);
  } else {
    console.log(`[Model] Reloading LM: ${lmModel || 'default'}${lmBackend ? ` (${lmBackend})` : ''}`);
  }

  try {
    // Rappelle init_service_wrapper (API Gradio native), PAS /v1/init —
    // confirme comme non fiable pour la quantification par un rapport de
    // bug independant sur ce meme projet (ace-step/ACE-Step#415 :
    // "Quantization appears available in the Gradio/handler path, but
    // support through the local REST API server startup/init path was
    // not confirmed"). callInitServiceWrapper lit l'etat LIVE actuel via
    // /config et ne modifie QUE le modele demande ici — la quantification
    // (et tout le reste) reste donc celle deja active, peu importe ce
    // qu'elle etait avant cet appel. C'est precisement ce qui manquait :
    // /v1/init ignorait silencieusement toute tentative de preserver la
    // quantification au fil des changements de modele.
    const overrides = new Map<number, unknown>([[MAIN_MODEL_PATH_COMPONENT_ID, model]]);
    // Composants LM (voir gradio-client.ts) : ne forcer que si explicitement
    // demande par l'appelant, sinon callInitServiceWrapper preserve l'etat
    // LM actuel automatiquement (meme principe que pour la quantification).
    if (lmModel) {
      overrides.set(57, true); // Initialize 5Hz LM
      overrides.set(53, lmModel); // 5Hz LM Model Path
    }
    if (lmBackend) {
      overrides.set(54, lmBackend); // 5Hz LM Backend
    }
    overrides.set(50, wantedVae); // VAE (the engine downloads ScragVAE on first use)
    const statusMessage = await callInitServiceWrapper(overrides);
    // The engine answers a failed reload (a download that failed, a model that does not load) with a status, not an error.
    if (initServiceFailed(statusMessage)) throw new Error(statusMessage.split('\n')[0]);
    if (vae) saveVaeChoice(vae);

    // Reset Gradio client to reconnect with new model state
    resetGradioClient();

    activeLoadedModel = model;
    if (lmModel) activeLmModel = lmModel;
    if (lmBackend) activeLmBackend = lmBackend;
    console.log(`[Model] Active: DiT=${activeLoadedModel}, LM=${activeLmModel} (${activeLmBackend})`);
    modelLoadingStatus = { state: 'ready', model };

    console.log(`[Model] Switched to ${model} successfully (in-process, no restart)`);
    console.log(`[Model] Status: ${statusMessage}`);
    // The reload dropped the engine's LoRA: put it back (same DiT) or forget it (another DiT), so that no song comes out
    // without a LoRA the interface still shows as loaded.
    const { reapplyLoraAfterReload } = await import('./lora.js');
    const lora = await reapplyLoraAfterReload(ditChanging);
    pipelineManager.resumeHealthCheck();
    res.json({ success: true, model, result: statusMessage, lora });
  } catch (error: any) {
    console.error(`[Model] Switch failed:`, error);
    modelLoadingStatus = { state: 'error', model: error.message };
    pipelineManager.resumeHealthCheck();
    res.status(500).json({ error: `Model switch failed: ${error.message}` });
  } finally {
    endModelSwitch();
  }
});

// The downloads under way (model menu), with the last percentage seen: a page that comes back shows them again.
router.get('/download-status', (_req, res: Response) => {
  res.json({ downloads: modelDownloads.running() });
});

// Download model with SSE progress. The download belongs to the server (services/model-download-jobs.ts): one per model,
// a second request follows the one under way, and a request that ends (tab change, reload, closed page) no longer
// stops it.
router.get('/download-model', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const model = req.query.model as string;
  if (!model) {
    res.status(400).json({ error: 'model parameter required' });
    return;
  }

  if (!isDownloadableModel(model)) {
    res.status(400).json({ error: `Unknown model: ${model}` });
    return;
  }

  // SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const stopFollowing = modelDownloads.follow(model, runModelDownload, (event) => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    if (event.status === 'done' || event.status === 'error') res.end();
  });
  req.on('close', stopFollowing);
});

/** Downloads a model of the menu with the `hf` command, then puts its files in place; reports through `send`. */
async function runModelDownload(model: string, send: (event: DownloadEvent) => void): Promise<void> {
  const ACESTEP_DIR = process.env.ACESTEP_PATH || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../ACE-Step-1.5');
  const modelDir = path.join(ACESTEP_DIR, 'checkpoints', model);
  const plan = downloadPlan(model, path.join(ACESTEP_DIR, 'checkpoints'))!;

  // Download via the `hf` command of huggingface_hub (same as all other models, with progress bar)
  const { spawn } = await import('child_process');
  const pythonPath = resolvePythonPath(ACESTEP_DIR);
  const proc = spawn(pythonPath, [
    // huggingface_hub.cli.hf (the `hf` command) exists from 0.32 on; huggingface_hub.commands, which held the old
    // huggingface-cli, was removed in 1.0, so the old module name broke every download on a newer hub.
    '-m', 'huggingface_hub.cli.hf', ...plan.args,
  ], {
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', HF_HUB_ENABLE_HF_TRANSFER: '1' },
  });

  proc.stdout?.on('data', (chunk: Buffer) => {
    const line = chunk.toString().trim();
    if (line) send({ status: 'progress', model, message: line });
  });
  proc.stderr?.on('data', (chunk: Buffer) => {
    const line = chunk.toString().trim();
    if (line && !line.includes('Warning')) send({ status: 'progress', model, message: line });
  });
  proc.on('error', (err) => send({ status: 'error', model, message: `Download failed: ${err.message}` }));
  proc.on('close', async (code) => {
    // A language model needs none of the post-processing below, which is made for DiT models (it would copy the config of the XL SFT into a folder that lacks one).
    if (code === 0 && isLmModel(model)) {
      send({ status: 'done', model, message: 'Download complete' });
      return;
    }
    if (code === 0) {
      // Post-process: rename safetensors + copy config from reference model
      try {
        const { readdirSync, existsSync, copyFileSync, renameSync, mkdirSync, rmSync } = await import('fs');
        // A model kept in a folder of its repository: its files move from the staging folder to checkpoints/<model>.
        if (plan.moveFrom && plan.staging) {
          mkdirSync(modelDir, { recursive: true });
          for (const f of readdirSync(plan.moveFrom)) renameSync(path.join(plan.moveFrom, f), path.join(modelDir, f));
          rmSync(plan.staging, { recursive: true, force: true });
          send({ status: 'progress', model, message: `Moved to checkpoints/${model}` });
        }
        // Rename a single .safetensors to model.safetensors if needed. Never a shard of a sharded model: its index names every
        // shard, and renaming the first one would break the model.
        if (!existsSync(path.join(modelDir, 'model.safetensors')) && !existsSync(path.join(modelDir, 'model.safetensors.index.json'))) {
          const files = readdirSync(modelDir).filter(f => f.endsWith('.safetensors'));
          if (files.length > 0) {
            renameSync(path.join(modelDir, files[0]), path.join(modelDir, 'model.safetensors'));
            send({ status: 'progress', model, message: `Renamed ${files[0]} → model.safetensors` });
          }
        }
        // Copy config.json from xl-sft if missing
        if (!existsSync(path.join(modelDir, 'config.json'))) {
          const refDir = path.join(ACESTEP_DIR, 'checkpoints', 'acestep-v15-xl-sft');
          for (const fname of ['config.json', 'configuration_acestep_v15.py', 'silence_latent.pt']) {
            const src = path.join(refDir, fname);
            if (existsSync(src)) {
              copyFileSync(src, path.join(modelDir, fname));
              send({ status: 'progress', model, message: `Copied ${fname} from xl-sft` });
            }
          }
        }
      } catch (e) {
        send({ status: 'progress', model, message: `Post-process warning: ${e}` });
      }
      send({ status: 'done', model, message: 'Download complete' });
    } else {
      send({ status: 'error', model, message: `Download failed (exit ${code})` });
    }
  });
}

router.get('/models', async (_req, res: Response) => {
  try {
    const ACESTEP_DIR = process.env.ACESTEP_PATH || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../ACE-Step-1.5');
    const checkpointsDir = path.join(ACESTEP_DIR, 'checkpoints');

    // All known DiT models from Gradio's model_downloader.py registry:
    // - MAIN_MODEL_COMPONENTS includes "acestep-v15-turbo" (bundled with main download)
    // - SUBMODEL_REGISTRY includes the rest (separate HuggingFace repos, auto-downloaded on init)
    // The models the Studio offers (2B and XL), from services/model-downloads.ts, where each one also has its download source.
    // A copy: the scan of the disk below adds whatever else it finds there.
    const ALL_DIT_MODELS = [...LISTED_DIT_MODELS];

    // Query Gradio /v1/models to get the currently loaded/active model
    let activeModel: string | null = null;
    try {
      const apiRes = await fetch(`${config.acestep.apiUrl}/v1/models`);
      if (apiRes.ok) {
        const data = await apiRes.json() as any;
        const gradioModels = data?.data?.models || data?.models || [];
        if (gradioModels.length > 0) {
          activeModel = gradioModels[0]?.name || null;
        }
      }
    } catch {
      // Gradio API unavailable
    }

    // Check which models are downloaded (exist on disk)
    // Matches Gradio's handler.py check_model_exists() and get_available_acestep_v15_models()
    const { existsSync, statSync } = await import('fs');
    const downloaded = new Set<string>();
    // Un dossier vide ou partiel (telechargement interrompu) ne compte pas : il faut au moins un fichier de poids,
    // comme le verifie le moteur (« DiT model ... not found, starting auto-download »).
    const { readdirSync: readModelDir } = await import('fs');
    const isVaeFolder = (dir: string): boolean => {
      try {
        const cfg = JSON.parse(readFileSync(path.join(dir, 'config.json'), 'utf8')) as { _class_name?: unknown };
        return cfg._class_name === 'AutoencoderOobleck';
      } catch { return false; }
    };
    const hasModelWeights = (dir: string): boolean => {
      try {
        return readModelDir(dir).some((f: string) => f.endsWith('.safetensors'));
      } catch { return false; }
    };
    for (const model of ALL_DIT_MODELS) {
      const modelPath = path.join(checkpointsDir, model);
      try {
        if (existsSync(modelPath) && statSync(modelPath).isDirectory() && hasModelWeights(modelPath)) {
          downloaded.add(model);
        }
      } catch { /* skip */ }
    }

    // Scan for any additional models on disk not in the registry
    // Detects: user-converted (BF16), merged, community, or LoRA-trained models
    // A valid model folder contains at least one .safetensors file
    try {
      const { readdirSync } = await import('fs');
      for (const entry of readdirSync(checkpointsDir)) {
        const entryPath = path.join(checkpointsDir, entry);
        try {
          if (!statSync(entryPath).isDirectory()) continue;
          // Skip known non-model dirs (LM models, VAE, embeddings), and any VAE variant (ScragVAE, a copy of it under
          // another name): its config.json names the VAE class, AutoencoderOobleck.
          if (entry.startsWith('acestep-5Hz-lm-') || entry === 'vae' || entry.startsWith('Qwen')) continue;
          if (isVaeFolder(entryPath)) continue;
          // Check if folder contains safetensors files (= it's a model)
          const files = readdirSync(entryPath);
          const hasSafetensors = files.some((f: string) => f.endsWith('.safetensors'));
          if (hasSafetensors) {
            downloaded.add(entry);
            if (!ALL_DIT_MODELS.includes(entry)) {
              ALL_DIT_MODELS.push(entry);
            }
          }
        } catch { /* skip unreadable entries */ }
      }
      // Also scan nested dirs (e.g. marcorez8/acestep-v15-xl-turbo-bf16)
      for (const entry of readdirSync(checkpointsDir)) {
        const entryPath = path.join(checkpointsDir, entry);
        try {
          if (!statSync(entryPath).isDirectory()) continue;
          // Check for nested model folders (HuggingFace org/repo style)
          for (const sub of readdirSync(entryPath)) {
            const subPath = path.join(entryPath, sub);
            if (!statSync(subPath).isDirectory()) continue;
            const subFiles = readdirSync(subPath);
            if (subFiles.some((f: string) => f.endsWith('.safetensors'))) {
              const fullName = `${entry}/${sub}`;
              downloaded.add(fullName);
              if (!ALL_DIT_MODELS.includes(fullName)) {
                ALL_DIT_MODELS.push(fullName);
              }
            }
          }
        } catch { /* skip */ }
      }
    } catch { /* checkpoints dir may not exist */ }

    // Modèles officiels du Model Zoo amont (github.com/ace-step/ACE-Step-1.5).
    // Tout ce qui n'y figure pas est marqué « personnalisé » dans l'UI : la
    // liste ne connaissait que la famille XL, d'où le badge sur des modèles
    // officiels comme acestep-v15-base.
    const KNOWN_MODELS = new Set([
      // Famille 2B
      'acestep-v15-base',
      'acestep-v15-sft',
      'acestep-v15-turbo',
      'acestep-v15-merge-base-turbo30',
      // Famille XL (DiT 4B)
      'acestep-v15-xl-base',
      'acestep-v15-xl-sft',
      'acestep-v15-xl-turbo',
      'acestep-v15-xl-turbo-bf16',
      'acestep-v15-xl-base-bf16',
      'acestep-v15-xl-merge-sft-turbo',
      'acestep-v15-xl-merge-base-turbo30',
    ]);

    const models = ALL_DIT_MODELS.map(name => ({
      name,
      is_active: name === activeModel || name === activeLoadedModel,
      is_preloaded: downloaded.has(name),
      is_custom: !KNOWN_MODELS.has(name),
    }));

    // Sort: active first, then downloaded, then alphabetical
    models.sort((a, b) => {
      if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
      if (a.is_preloaded !== b.is_preloaded) return a.is_preloaded ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    // The language models, for the selector of the LM: what is on the disk (a folder with its config and weights), so that the interface can offer to download the rest.
    const lmOnDisk = (name: string): boolean => {
      try {
        const dir = path.join(checkpointsDir, name);
        return existsSync(path.join(dir, 'config.json')) && readdirSync(dir).some((f: string) => f.endsWith('.safetensors'));
      } catch { return false; }
    };
    const lmNames = [...LISTED_LM_MODELS];
    try {
      for (const entry of readdirSync(checkpointsDir)) if (entry.startsWith('acestep-5Hz-lm-') && !lmNames.includes(entry)) lmNames.push(entry);
    } catch { /* checkpoints dir may not exist */ }
    const lm_models = lmNames.map(name => ({ name, is_preloaded: lmOnDisk(name) }));

    res.json({ models, lm_models });
  } catch (error) {
    console.error('Models error:', error);
    res.status(500).json({ error: (error as Error).message });
  }
});

// GET /api/generate/random-description
// Les exemples du moteur (ACE-Step-1.5/.../examples/example_*.json) sont
// multilingues : un tirage peut renvoyer une description en chinois ou en
// japonais, inutilisable pour qui ne lit pas ces langues. On lit d'abord un
// fichier local ; le moteur ne sert plus que de repli.
router.get('/random-description', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const localPath = path.join(moduleDir, '../../data/random-descriptions.json');
    if (existsSync(localPath)) {
      const list = JSON.parse(readFileSync(localPath, 'utf-8'));
      if (Array.isArray(list) && list.length) {
        const pick = list[Math.floor(Math.random() * list.length)];
        return res.json({
          description: pick.description || '',
          instrumental: pick.instrumental ?? false,
          vocalLanguage: pick.vocal_language || 'unknown',
        });
      }
    }

    const r = await fetch(`${config.acestep.apiUrl}/create_random_sample`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sample_type: 'simple_mode' }),
    });
    if (!r.ok) throw new Error(`/create_random_sample HTTP ${r.status}`);
    const wrapped: any = await r.json();
    const data = wrapped?.data ?? wrapped ?? {};
    res.json({
      description: data.prompt || data.description || data.caption || '',
      instrumental: data.instrumental ?? false,
      vocalLanguage: data.vocal_language || data.vocalLanguage || 'unknown',
    });
  } catch (error) {
    console.error('Random description error:', error);
    res.status(500).json({ error: (error as Error).message });
  }
});

// Create Sample endpoint - LLM generates caption/lyrics/metadata from description (Simple Mode).
// Calls our custom /v1/create_sample_from_query (inspiration path) — runs the LLM directly
// on the description to AUTO-GENERATE lyrics. Do NOT use upstream /format_input here:
// that endpoint requires user-provided lyrics and forces "[Instrumental]" if they're empty.
router.post('/create-sample', authMiddleware, blockWhileTraining, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { query, instrumental, vocalLanguage, lmTemperature } = req.body;

    if (!query) {
      res.status(400).json({ error: 'query (song description) is required' });
      return;
    }

    const r = await fetch(`${config.acestep.apiUrl}/v1/create_sample_from_query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        instrumental: instrumental ?? false,
        vocal_language: vocalLanguage || null,
        temperature: lmTemperature ?? 0.85,
      }),
    });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error(`/v1/create_sample_from_query HTTP ${r.status}: ${text.slice(0, 200)}`);
    }
    const wrapped: any = await r.json();
    if (wrapped?.code && wrapped.code !== 200 && wrapped?.error) {
      throw new Error(wrapped.error);
    }
    const data = wrapped?.data ?? wrapped ?? {};

    res.json({
      caption: data.caption || '',
      lyrics: data.lyrics || '',
      bpm: data.bpm || 0,
      duration: data.duration || -1,
      keyScale: data.key_scale || '',
      // Empty (not 'en') when neither the LM nor the caller gave one: the client must not take a made-up English for the LM's choice.
      vocalLanguage: data.vocal_language || vocalLanguage || '',
      timeSignature: data.time_signature || '',
      instrumental: data.instrumental ?? instrumental ?? false,
      status: 'Sample created',
    });
  } catch (error) {
    console.error('[CreateSample] Error:', error);
    res.status(500).json({ error: (error as Error).message });
  }
});

// Format endpoint - uses LLM to enhance style/lyrics
router.post('/format', authMiddleware, blockWhileTraining, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { caption, lyrics, bpm, duration, keyScale, timeSignature, temperature, topK, topP, lmModel, lmBackend, vocalLanguage } = req.body;

    if (!caption && !lyrics) {
      res.status(400).json({ error: 'Caption/style or lyrics is required' });
      return;
    }

    const ACESTEP_API_URL = config.acestep.apiUrl;

    // Build param_obj for the REST API
    const paramObj: Record<string, unknown> = {};
    if (bpm && bpm > 0) paramObj.bpm = bpm;
    if (duration && duration > 0) paramObj.duration = duration;
    if (keyScale) paramObj.key = keyScale;
    if (timeSignature) paramObj.time_signature = timeSignature;

    // Call FastAPI /format_input (upstream replaced Gradio /format_caption + /format_lyrics
    // with a single endpoint that returns caption + lyrics + metadata in one call).
    try {
      console.log('[Format] Calling /format_input...');
      const r = await fetch(`${ACESTEP_API_URL}/format_input`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: caption || '',
          lyrics: lyrics || '',
          temperature: temperature ?? 0.85,
        }),
      });
      if (!r.ok) {
        const text = await r.text().catch(() => '');
        throw new Error(`/format_input HTTP ${r.status}: ${text.slice(0, 200)}`);
      }
      const wrapped: any = await r.json();
      if (wrapped?.code && wrapped.code !== 200 && wrapped?.error) {
        throw new Error(wrapped.error);
      }
      const d = wrapped?.data ?? wrapped ?? {};

      res.json({
        caption: d.caption || caption,
        lyrics: d.lyrics || lyrics || '',
        bpm: d.bpm || (bpm ?? 0),
        duration: d.duration || (duration ?? -1),
        key_scale: d.key_scale || keyScale || '',
        vocal_language: d.vocal_language || vocalLanguage || 'unknown',
        time_signature: d.time_signature || timeSignature || '',
      });
      return;
    } catch (gradioErr: any) {
      console.error('[Format] /format_input failed, falling back to python spawn:', gradioErr?.message);
    }

    // Fallback: Python spawn (only reached when Gradio is unreachable)
    const { spawn } = await import('child_process');
    const ACESTEP_DIR = process.env.ACESTEP_PATH || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../ACE-Step-1.5');
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const SCRIPTS_DIR = path.join(__dirname, '../../scripts');
    const FORMAT_SCRIPT = path.join(SCRIPTS_DIR, 'format_sample.py');
    const pythonPath = resolvePythonPath(ACESTEP_DIR);

    const args = [FORMAT_SCRIPT, '--caption', caption, '--json'];
    if (lyrics) args.push('--lyrics', lyrics);
    if (bpm && bpm > 0) args.push('--bpm', String(bpm));
    if (duration && duration > 0) args.push('--duration', String(duration));
    if (keyScale) args.push('--key-scale', keyScale);
    if (timeSignature) args.push('--time-signature', timeSignature);
    if (temperature !== undefined) args.push('--temperature', String(temperature));
    if (topK && topK > 0) args.push('--top-k', String(topK));
    if (topP !== undefined) args.push('--top-p', String(topP));
    if (lmModel) args.push('--lm-model', lmModel);
    if (lmBackend) args.push('--lm-backend', lmBackend);

    console.log(`[Format] Fallback spawn: ${pythonPath} ${args.join(' ')}`);
    const result = await new Promise<{ success: boolean; data?: any; error?: string }>((resolve) => {
      const proc = spawn(pythonPath, args, {
        cwd: ACESTEP_DIR,
        env: { ...process.env, ACESTEP_PATH: ACESTEP_DIR },
      });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => { stdout += data.toString(); });
      proc.stderr.on('data', (data) => { stderr += data.toString(); });

      proc.on('close', (code) => {
        if (code === 0 && stdout) {
          const lines = stdout.trim().split('\n');
          let jsonStr = '';
          for (let i = lines.length - 1; i >= 0; i--) {
            if (lines[i].startsWith('{')) { jsonStr = lines[i]; break; }
          }
          try {
            const parsed = JSON.parse(jsonStr || stdout);
            resolve({ success: true, data: parsed });
          } catch {
            console.error('[Format] Failed to parse stdout:', stdout.slice(0, 500));
            resolve({ success: false, error: 'Failed to parse format result' });
          }
        } else {
          console.error(`[Format] Process exited with code ${code}`);
          if (stdout) console.error('[Format] stdout:', stdout.slice(0, 1000));
          if (stderr) console.error('[Format] stderr:', stderr.slice(0, 1000));
          resolve({ success: false, error: stderr || stdout || `Format process exited with code ${code}` });
        }
      });

      proc.on('error', (err) => {
        console.error('[Format] Spawn error:', err.message);
        resolve({ success: false, error: err.message });
      });
    });

    if (result.success && result.data) {
      res.json(result.data);
    } else {
      console.error('[Format] Python error:', result.error);
      res.status(500).json({ success: false, error: result.error });
    }
  } catch (error) {
    console.error('[Format] Route error:', error);
    res.status(500).json({ error: (error as Error).message });
  }
});

export default router;
