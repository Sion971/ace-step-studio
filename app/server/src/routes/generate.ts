// routes/generate.ts: a song asked for, followed, cancelled. The models are in models.ts, the writing help in writing.ts,
// the computer in machine.ts, all under /api/generate.
import { Router, Response } from 'express';
import multer from 'multer';
import path from 'path';
import { pool } from '../db/pool.js';
import { generateUUID } from '../db/sqlite.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { blockWhileTraining } from '../middleware/training-busy.js';
import { wantsFavoriteStyle } from '../services/empty-style.js';
import { favoriteStyleText } from './saved-styles.js';
import {
  QueueFullError,
  generateMusicViaAPI,
  getJobStatus,
  cancelAllJobs,
  interruptEngine,
  stopJob,
  hasUnfinishedGeneration,
} from '../services/acestep.js';
import { generationFields, type GenerationParams } from '../../../shared/generation-params.js';
import { getStorageProvider } from '../services/storage/factory.js';
import { consumeCoverState, getCoverState } from '../services/cover-jobs.js';
import { finishSong } from '../services/finished-songs.js';

/**
 * True while the AI cover of a finished job is not yet saved on the song. The interface stops watching a job when its
 * audio is done, so it asks for this flag again and refreshes the list when it turns false (otherwise the cover only shows
 * after F5). The entry is consumed only AFTER the image is stored and the song updated — a 'ready' entry still counts.
 */
function isCoverPending(jobId: string): boolean {
  return getCoverState(jobId) !== undefined;
}

const router = Router();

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
    // Every field a generation has (shared/generation-params.ts), and nothing else the body may hold. Kept with the song.
    const params = generationFields(req.body as GenerationParams) as GenerationParams;
    if (typeof params.workspaceId !== 'string' || !params.workspaceId) delete params.workspaceId;

    if (!params.customMode && !params.songDescription) {
      res.status(400).json({ error: 'Song description required for simple mode' });
      return;
    }

    if (params.customMode && !params.style && !params.lyrics && !params.referenceAudioUrl) {
      res.status(400).json({ error: 'Style, lyrics, or reference audio required for custom mode' });
      return;
    }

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
    let hfJobId: string;
    try {
      ({ jobId: hfJobId } = await generateMusicViaAPI(params, (taskId) => finishSong(localJobId, taskId)));
    } catch (error) {
      // Never queued: its row must not go on waiting (a page that reloads would show it for ever).
      await pool.query(
        "UPDATE generation_jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?", [(error as Error).message, localJobId]);
      if (!(error instanceof QueueFullError)) throw error;
      res.status(429).json({ error: error.message, code: 'queue_full' });
      return;
    }

    // Update job with ACE-Step task ID
    await pool.query(
      // A song refused at once may have ended already: its status stays.
      `UPDATE generation_jobs SET acestep_task_id = ?, status = CASE WHEN status = 'queued' THEN 'running' ELSE status END,
              updated_at = datetime('now') WHERE id = ?`,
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

    let job = jobResult.rows[0];

    if (job.user_id !== req.user!.id) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    // The server ends the song itself (services/finished-songs.ts), with or without a page: this only tells where it stands.
    if (['pending', 'queued', 'running'].includes(job.status) && job.acestep_task_id) {
      const live = await getJobStatus(job.acestep_task_id);
      if (live.status === 'queued' || live.status === 'running') {
        res.json({
          jobId: req.params.jobId,
          status: live.status,
          queuePosition: live.queuePosition,
          etaSeconds: live.etaSeconds,
          progress: live.progress,
          stage: live.stage,
          coverPending: isCoverPending(req.params.jobId),
        });
        return;
      }
      // Over: answered once its songs are in the library, so that the page finds them there.
      await finishSong(req.params.jobId, job.acestep_task_id);
      job = (await pool.query('SELECT status, result, error FROM generation_jobs WHERE id = ?', [req.params.jobId])).rows[0];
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

    // The page knows the song by the id of its row, the queue by its own (acestep_task_id)
    const found = await pool.query('SELECT acestep_task_id FROM generation_jobs WHERE id = ? AND user_id = ?', [jobId, req.user!.id]);
    if (found.rows.length === 0) {
      res.json({ cancelled: false });
      return;
    }
    const cancelled = await stopJob(found.rows[0].acestep_task_id);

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

// POST /api/generate/reset — Hard reset: cancel + interrupt Gradio DiT diffusion
router.post('/reset', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    // 1. Cancel all queued jobs. Asked BEFORE they are marked failed: the engine's cancel flag must only be armed when a
    // generation is really there to stop. Armed with none running (a cancel during the LM draft), it stayed set and killed
    // the NEXT generation at its first step.
    const somethingToInterrupt = hasUnfinishedGeneration();
    cancelAllJobs();

    // Drop in-flight cover-gen entries for this user's jobs, so their places are not kept for ever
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
    const gradioCancel = somethingToInterrupt && await interruptEngine();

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

export default router;
