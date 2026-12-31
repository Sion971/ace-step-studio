import { Router, Response } from 'express';
import { pool } from '../db/pool.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';

// Not here: the language of the vocals, which starts as that of the page. Nor the steps, the guidance, the shift, ADG, the sampler and the scheduler. The model decides them (applyModelDefaults in
// CreatePanel.tsx, utils/benchmarkSettings.ts); a value given here would pass for the user's own.
const DEFAULTS: Record<string, unknown> = {
  customMode: false,
  instrumental: false,
  vocalGender: '',
  duration: -1,
  batchSize: 1,
  bulkCount: 1,
  thinking: false,
  enhance: false,
  audioFormat: 'mp3',
  inferMethod: 'ode',
  lmModel: 'acestep-5Hz-lm-4B',
  lmTemperature: 0.8,
  lmCfgScale: 2.2,
  lmTopK: 0,
  lmTopP: 0.92,
  lmNegativePrompt: 'NO USER INPUT',
  mp3Bitrate: '128k',
  mp3SampleRate: 48000,
};

/** What is stored; nothing when it cannot be read. */
function parse(stored: string | null | undefined): Record<string, unknown> {
  try { return stored ? JSON.parse(stored) : {}; } catch { return {}; }
}

const router = Router();

router.get('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await pool.query(
      'SELECT settings FROM users WHERE id = ?',
      [req.user!.id]
    );
    res.json({ ...DEFAULTS, ...parse(result.rows[0]?.settings) });
  } catch (error) {
    // Not the defaults: they would pass for the user's settings, and be saved over them.
    console.error('Get settings error:', error);
    res.status(500).json({ error: 'Failed to read the settings' });
  }
});

router.put('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    // Merged by the database, in one step: of two tabs that save together, the second would otherwise put back what it had read.
    const patch = JSON.stringify(req.body ?? {});
    await pool.query(
      `UPDATE users SET settings = json_patch(CASE WHEN json_valid(settings) THEN settings ELSE '{}' END, ?), updated_at = datetime('now') WHERE id = ?`,
      [patch, req.user!.id]
    );
    const result = await pool.query('SELECT settings FROM users WHERE id = ?', [req.user!.id]);
    res.json({ ...DEFAULTS, ...parse(result.rows[0]?.settings) });
  } catch (error) {
    console.error('Save settings error:', error);
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

export default router;
