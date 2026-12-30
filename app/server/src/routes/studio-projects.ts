// routes/studio-projects.ts
//
// Projets de l'onglet Studio : la session de l'editeur multipiste (pistes, clips,
// volumes, panoramiques, fondus, marqueurs... format .amss d'AudioMass) rangee
// cote serveur, par utilisateur, pour pouvoir la rouvrir plus tard. Sans cela
// "Enregistrer la session" de l'editeur ne fait que telecharger un fichier dans le
// navigateur, que l'on ne retrouve pas.
//
// Dossier : <data>/studio-projects/<userId>/<id>.amss + <id>.json (nom, date).

import { Router, Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { mkdirSync, existsSync } from 'fs';
import { readFile, writeFile, rename, unlink, stat } from 'fs/promises';
import path from 'path';
import { trashProject } from '../services/song-trash.js';
import { projectsOf, readProject, userDir, writeProjectMeta, type ProjectMeta } from '../services/studio-projects.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';

const router = Router();

// Audio brut en flottants 32 bits : un morceau en plusieurs pistes pese vite plusieurs centaines de Mo.
const MAX_BYTES = 1024 * 1024 * 1024;

export function cleanName(raw: unknown): string {
  const name = String(raw ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80);
  return name || 'Projet';
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      try {
        const dir = userDir((req as AuthenticatedRequest).user!.id);
        mkdirSync(dir, { recursive: true });
        cb(null, dir);
      } catch (e) {
        cb(e as Error, '');
      }
    },
    filename: (_req, _file, cb) => cb(null, `.upload-${randomUUID()}.tmp`),
  }),
  limits: { fileSize: MAX_BYTES },
});

/** What the page sees of a project. */
const shown = ({ id, name, size, updatedAt }: ProjectMeta): ProjectMeta => ({ id, name, size, updatedAt });
/** One the editor can reach: not in the bin. */
const live = async (userId: string, id: string) => {
  const project = await readProject(userId, id);
  return project && !project.deletedAt ? project : null;
};

router.get('/', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const list = (await projectsOf(req.user!.id)).filter((p) => !p.deletedAt).map(shown);
    list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ projects: list });
  } catch (error) {
    console.error('List studio projects error:', error);
    res.status(500).json({ error: 'Failed to list projects' });
  }
});

// Create a project, or replace one (field "id"). The file is in the field "project", the name in "name".
router.post('/', authMiddleware, upload.single('project'), async (req: AuthenticatedRequest, res: Response) => {
  const tmp = req.file?.path;
  try {
    if (!req.file || !tmp) {
      res.status(400).json({ error: 'No project file received (field "project" expected).' });
      return;
    }
    const dir = userDir(req.user!.id);
    const asked = typeof req.body?.id === 'string' ? req.body.id : '';
    const previous = asked ? await live(req.user!.id, asked) : null;
    if (asked && !previous) {
      await unlink(tmp).catch(() => {});
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const id = previous?.id ?? randomUUID();
    const name = req.body?.name ? cleanName(req.body.name) : previous?.name || 'Projet';
    await rename(tmp, path.join(dir, `${id}.amss`));
    await writeProjectMeta(req.user!.id, id, { name, updatedAt: new Date().toISOString() });
    const meta = shown((await readProject(req.user!.id, id))!);
    res.status(asked ? 200 : 201).json({ project: meta });
  } catch (error) {
    if (tmp) await unlink(tmp).catch(() => {});
    console.error('Save studio project error:', error);
    res.status(500).json({ error: 'Failed to save project' });
  }
});

// Automatic backup ("draft"): one per user, overwritten each time, never listed with the projects. Registered before the /:id routes.
router.get('/draft', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const dir = userDir(req.user!.id);
    const st = await stat(path.join(dir, 'draft.amss')).catch(() => null);
    if (!st) { res.json({ draft: null }); return; }
    let updatedAt = st.mtime.toISOString();
    try { updatedAt = String(JSON.parse(await readFile(path.join(dir, 'draft.json'), 'utf-8')).updatedAt || updatedAt); } catch { /* the file date will do */ }
    res.json({ draft: { updatedAt, size: st.size } });
  } catch (error) {
    console.error('Read studio draft error:', error);
    res.status(500).json({ error: 'Failed to read the backup' });
  }
});

router.get('/draft/file', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  try {
    const file = path.join(userDir(req.user!.id), 'draft.amss');
    if (!existsSync(file)) { res.status(404).json({ error: 'No backup' }); return; }
    res.type('application/octet-stream').sendFile(file);
  } catch (error) {
    console.error('Read studio draft error:', error);
    res.status(500).json({ error: 'Failed to read the backup' });
  }
});

router.put('/draft', authMiddleware, upload.single('project'), async (req: AuthenticatedRequest, res: Response) => {
  const tmp = req.file?.path;
  try {
    if (!req.file || !tmp) { res.status(400).json({ error: 'No project file received (field "project" expected).' }); return; }
    const dir = userDir(req.user!.id);
    await rename(tmp, path.join(dir, 'draft.amss'));
    const updatedAt = new Date().toISOString();
    await writeFile(path.join(dir, 'draft.json'), JSON.stringify({ updatedAt }), 'utf-8');
    res.json({ draft: { updatedAt, size: req.file.size } });
  } catch (error) {
    if (tmp) await unlink(tmp).catch(() => {});
    console.error('Save studio draft error:', error);
    res.status(500).json({ error: 'Failed to save the backup' });
  }
});

router.delete('/draft', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const dir = userDir(req.user!.id);
    await unlink(path.join(dir, 'draft.amss')).catch(() => {});
    await unlink(path.join(dir, 'draft.json')).catch(() => {});
    res.json({ success: true });
  } catch (error) {
    console.error('Delete studio draft error:', error);
    res.status(500).json({ error: 'Failed to delete the backup' });
  }
});

router.get('/:id/file', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const file = path.join(userDir(req.user!.id), `${id}.amss`);
    if (!(await live(req.user!.id, id))) { res.status(404).json({ error: 'Project not found' }); return; }
    res.type('application/octet-stream').sendFile(file);
  } catch (error) {
    console.error('Read studio project error:', error);
    res.status(500).json({ error: 'Failed to read project' });
  }
});

// To the bin (services/song-trash.ts).
router.delete('/:id', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!(await live(req.user!.id, id))) { res.status(404).json({ error: 'Project not found' }); return; }
    await trashProject(req.user!.id, id);
    res.json({ success: true });
  } catch (error) {
    console.error('Delete studio project error:', error);
    res.status(500).json({ error: 'Failed to delete project' });
  }
});

export default router;
