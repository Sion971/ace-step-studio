// routes/trash.ts: the bin (services/song-trash.ts). A song goes there by DELETE /api/songs/:id, imported audio by DELETE
// /api/reference-tracks/:id, a project of the editor by DELETE /api/studio-projects/:id, a LoRA by DELETE
// /api/lora/available/:name.
import { Router, type Response } from 'express';
import { authMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import { emptyTrash, restoreSongs, TRASH_DAYS, trashedSongs } from '../services/song-trash.js';

const router = Router();
router.use(authMiddleware);

const areIds = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 5000 && value.every((id) => typeof id === 'string');

const answer = (work: (req: AuthenticatedRequest) => Promise<object | null>) => async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const result = await work(req);
    if (result) res.json(result);
    else res.status(400).json({ error: 'A list of songs is expected' });
  } catch (error) {
    console.error('[Trash]', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

router.get('/', answer(async (req) => {
  const songs = await trashedSongs(req.user!.id);
  return { songs, bytes: songs.reduce((sum, song) => sum + song.bytes, 0), days: TRASH_DAYS };
}));

router.post('/restore', answer(async (req) => (areIds(req.body?.ids) ? { restored: await restoreSongs(req.user!.id, req.body.ids) } : null)));

/** Without `ids`: the whole bin. */
router.post('/empty', answer(async (req) => {
  const ids: unknown = req.body?.ids;
  return ids === undefined || areIds(ids) ? emptyTrash(req.user!.id, ids) : null;
}));

export default router;
