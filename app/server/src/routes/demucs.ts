// routes/demucs.ts
//
// Separation de stems via Demucs, dans son venv Python ISOLE (voir
// config.demucs, distinct de config.pipeline et config.basicPitch).
// Appel PONCTUEL — spawn, attente, resultat, fin — meme principe que
// routes/midi.ts, mais produit PLUSIEURS fichiers (4 ou 6 stems) au lieu
// d'un seul : chaque stem est depose dans un dossier de staging dedie,
// servi en HTTP, plutot qu'envoye directement en reponse.
//
// Remplace la separation precedente, cote navigateur uniquement
// (demucs-web/, WASM) : fonctionnelle mais plafonnee par la RAM du poste
// client, en particulier pour le mode 6 stems (confirme a l'epoque comme
// un vrai blocage). L'inference Python native cote serveur n'a pas cette
// limite.

import { Router, Request, Response } from 'express';
import multer from 'multer';
import { spawn } from 'child_process';
import { existsSync, mkdtempSync, mkdirSync, renameSync, rmSync, readdirSync, statSync } from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { config } from '../config/index.js';
import { generationActive } from '../services/acestep.js';
import { aiCover } from '../services/ai-cover.js';
import { stemCard, demucsPythons, firstDevice, runDemucsScript, separateWithFallback } from '../services/stem-card.js';

const router = Router();

/** Purge les sous-dossiers de staging plus vieux que le TTL configure.
 *  Autonome (pas de dependance a un planificateur externe) — lance une
 *  fois au demarrage du serveur puis toutes les 10 minutes. */
function purgeExpiredStems(): void {
  if (!existsSync(config.demucsStaging.dir)) return;
  const now = Date.now();
  for (const entry of readdirSync(config.demucsStaging.dir)) {
    const entryPath = path.join(config.demucsStaging.dir, entry);
    try {
      const age = now - statSync(entryPath).mtimeMs;
      if (age > config.demucsStaging.ttlMs) {
        rmSync(entryPath, { recursive: true, force: true });
        console.log(`[demucs] Staging purge : ${entry} (age ${Math.round(age / 60000)} min)`);
      }
    } catch {
      // Dossier deja supprime entre-temps (purge concurrente) — ignore.
    }
  }
}

mkdirSync(config.demucsStaging.dir, { recursive: true });
purgeExpiredStems();
setInterval(purgeExpiredStems, 10 * 60 * 1000);

// Meme limite de taille et meme raisonnement que midi.ts : un WAV PCM
// brut non compresse pour un morceau de ~10 minutes en stereo 44100 Hz
// 16 bits pese ~214 Mo, 250 Mo couvre confortablement ce cas avec de la
// marge pour un format deja compresse (mp3/flac) plus long encore.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 250 * 1024 * 1024 } });

/** A JSON list of seconds; anything else is none. */
function wordTimes(raw: unknown): number[] {
  try {
    const list: unknown = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(list) ? list.filter((x): x is number => Number.isFinite(x)) : [];
  } catch {
    return [];
  }
}

router.post('/separate', upload.single('audio'), async (req: Request, res: Response) => {
  if (!req.file) {
    res.status(400).json({ error: 'No audio file received (field "audio" expected).' });
    return;
  }

  // 'voice': the vocals alone, by the model tuned for them (the score). '2': the voice and the instrumental, with the
  // moments the words are sung (routes/sung-words.ts) to know the voice from an instrument taken for one.
  const stemMode = ['6', 'voice', '2'].includes(req.body?.stems) ? String(req.body.stems) : '4';

  const words = stemMode === '2' ? wordTimes(req.body?.words) : [];

  // Dossier temporaire dedie a CETTE requete pour le fichier d'entree et
  // la sortie brute de Demucs — nettoye systematiquement en fin de
  // traitement (succes ou echec). Distinct du dossier de staging final
  // (plus bas), qui lui doit survivre le temps que le navigateur
  // recupere chaque stem.
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'demucs-'));
  const inputPath = path.join(tmpDir, 'input' + path.extname(req.file.originalname || '.wav'));
  const rawOutputDir = path.join(tmpDir, 'stems');

  try {
    const fs = await import('fs/promises');
    await fs.writeFile(inputPath, req.file.buffer);
    // By a file: a long rap has more words than a command line can hold.
    const wordsPath = path.join(tmpDir, 'words.json');
    if (words.length) await fs.writeFile(wordsPath, JSON.stringify(words));

    // Python du moteur d'abord (carte NVIDIA possible), puis celui des outils audio (processeur).
    // Carte prise (stemCard) seulement pour le Python du moteur hors processeur impose : la prochaine generation attend.
    const pythons = demucsPythons(config.pipeline.pythonPath, config.demucs.pythonPath, existsSync);
    const result = await separateWithFallback(pythons, (python, device) => runDemucsScript({
      python,
      args: [config.demucs.scriptPath, inputPath, rawOutputDir, stemMode, ...(words.length ? [wordsPath] : [])],
      device,
      holdCard: device !== 'cpu' && python === config.pipeline.pythonPath,
      card: stemCard,
      timeoutMs: config.demucs.timeoutMs,
      spawnFn: spawn,
      log: (text) => console.log(`[demucs] ${text}`),
      // Une generation, ou une pochette IA en cours (elle prend aussi la carte) : processeur.
    }), firstDevice(generationActive() || aiCover.busy(), process.env.DEMUCS_DEVICE));
    if (result.code === 'no-demucs') {
      result.error = `Demucs could not be loaded (${result.error ?? 'import failed'}). Run install.sh (or install.bat) again.`;
    }

    if (!result.success || !result.stems) {
      res.status(500).json({ error: result.error || 'Separation failed, unknown reason.' });
      return;
    }

    // Deplace les stems vers le dossier de staging public (purge
    // automatique par TTL, voir config.demucsStaging), sous un
    // identifiant unique par requete pour ne jamais collisionner avec
    // une autre separation en cours.
    const stagingId = randomUUID();
    const stagingDir = path.join(config.demucsStaging.dir, stagingId);
    mkdirSync(stagingDir, { recursive: true });

    const stemUrls: Record<string, string> = {};
    for (const [stemName, stemPath] of Object.entries(result.stems)) {
      const destPath = path.join(stagingDir, `${stemName}.wav`);
      renameSync(stemPath, destPath);
      stemUrls[stemName] = `/api/demucs/stems/${stagingId}/${stemName}.wav`;
    }

    res.json({
      success: true,
      model: result.model,
      elapsedSeconds: result.elapsedSeconds,
      device: result.device,
      wordless: result.wordless,
      stems: stemUrls,
    });
  } catch (error) {
    console.error('[demucs] Separation error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error.' });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// GET /api/demucs/stems/:stagingId/:fileName — sert un stem depose en
// staging. Validation stricte du nom de fichier (pas de traversee de
// chemin possible via ".." ou un separateur) avant toute resolution de
// chemin disque.
router.get('/stems/:stagingId/:fileName', (req: Request, res: Response) => {
  const { stagingId, fileName } = req.params;
  if (!/^[a-f0-9-]+$/i.test(stagingId) || !/^[a-zA-Z0-9_-]+\.wav$/.test(fileName)) {
    res.status(400).json({ error: 'Invalid identifier or file name.' });
    return;
  }

  const filePath = path.join(config.demucsStaging.dir, stagingId, fileName);
  if (!existsSync(filePath)) {
    res.status(404).json({ error: 'Stem not found (it may already have been purged).' });
    return;
  }

  res.sendFile(filePath);
});

export default router;
