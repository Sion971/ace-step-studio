// routes/backup.ts
//
// Settings → Backup → "Export my library": the browser downloads a .tar made on the fly (services/library-backup.ts).
// A plain link cannot send the session token, and fetching the archive in JavaScript would hold gigabytes in memory, so the
// page first asks for a one-time ticket (POST /ticket, with its token), then opens /export?ticket=… as a normal download.
// A ticket works once, for one minute.
import { Router, Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { config } from '../config/index.js';
import { db } from '../db/pool.js';
import { writeLibraryBackup } from '../services/library-backup.js';
import { PROJECTS_DIR } from './studio-projects.js';

const router = Router();
const TICKET_TTL_MS = 60_000;
const tickets = new Map<string, { userId: string; until: number }>();

router.post('/ticket', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const now = Date.now();
  for (const [k, v] of tickets) if (v.until <= now) tickets.delete(k);
  const ticket = randomBytes(24).toString('hex');
  tickets.set(ticket, { userId: req.user!.id, until: now + TICKET_TTL_MS });
  res.json({ ticket });
});

router.get('/export', async (req: Request, res: Response) => {
  const ticket = String(req.query.ticket || '');
  const entry = tickets.get(ticket);
  tickets.delete(ticket);
  if (!entry || entry.until <= Date.now()) {
    res.status(403).json({ error: 'This download link has expired. Start the export again from the Settings.' });
    return;
  }

  const day = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/x-tar');
  res.setHeader('Content-Disposition', `attachment; filename="ace-step-studio-backup-${day}.tar"`);
  res.setHeader('Cache-Control', 'no-store');
  try {
    await writeLibraryBackup({
      db,
      version: process.env.npm_package_version || '2.0.0',
      dbPath: config.database.path,
      audioDir: config.storage.audioDir,
      projectsDir: PROJECTS_DIR,
      loraDir: path.join(config.pipeline.aceStepDir, 'lora_output'),
    }, res);
  } catch (err) {
    console.error('[backup] export failed:', (err as Error).message);
    if (!res.headersSent) res.status(500).json({ error: 'The export failed; see the Studio terminal.' });
    else res.destroy(err as Error);
  }
});

export default router;
