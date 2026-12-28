// routes/demucs.ts
//
// Separation de stems via Demucs, dans son venv Python ISOLE (voir
// config.demucs, distinct de config.pipeline et config.basicPitch).
// Appel PONCTUEL — spawn, attente, resultat, fin — meme principe que
// routes/midi.ts, mais produit PLUSIEURS fichiers (4 ou 6 stems) au lieu
// d'un seul : les stems sont gardes (services/kept-results.ts) et servis
// en HTTP, plutot qu'envoyes directement en reponse. Le meme audio demande
// de nouveau est rendu tout de suite.
//
// Remplace la separation precedente, cote navigateur uniquement
// (demucs-web/, WASM) : fonctionnelle mais plafonnee par la RAM du poste
// client, en particulier pour le mode 6 stems (confirme a l'epoque comme
// un vrai blocage). L'inference Python native cote serveur n'a pas cette
// limite.

import { Router, Request, Response } from 'express';
import multer from 'multer';
import { spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { config } from '../config/index.js';
import { keptResults } from '../services/kept-audio-results.js';
import { keyOf, type Kept } from '../services/kept-results.js';
import { work } from '../services/work.js';
import { demucsPythons, firstDevice, runDemucsScript, separateWithFallback } from '../services/stem-card.js';

const router = Router();

/** Changer ce nombre quand la separation change : les resultats gardes ne valent plus. */
const VERSION = 'stems-1';
/** Le modele de secours, pris quand celui de la voix n'a pas pu etre telecharge (scripts/demucs_separate.py). */
const LESSER_VOICE_MODEL = 'htdemucs';

const keyFor = (audio: Buffer, stemMode: string, words: number[]) => keyOf(audio, VERSION, stemMode, JSON.stringify(words));

/** La reponse d'une separation, a partir de ce qui est garde. */
function answerFrom(key: string, kept: Kept, elapsedSeconds: unknown) {
  const { order, ...info } = kept.info;
  const names = Array.isArray(order) ? order as string[] : kept.names.map((name) => name.replace(/\.wav$/, ''));
  return {
    success: true,
    ...info,
    elapsedSeconds,
    stems: Object.fromEntries(names.map((name) => [name, `/api/demucs/stems/${key}/${name}.wav`])),
  };
}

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

  const key = keyFor(req.file.buffer, stemMode, words);
  const already = keptResults.get(key);
  if (already) {
    console.log('[demucs] deja separe : les pistes gardees resservent');
    res.json(answerFrom(key, already, 0));
    return;
  }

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
    // Carte prise (work.ts) seulement pour le Python du moteur hors processeur impose : la prochaine generation attend.
    const pythons = demucsPythons(config.pipeline.pythonPath, config.demucs.pythonPath, existsSync);
    const result = await separateWithFallback(pythons, (python, device) => runDemucsScript({
      python,
      args: [config.demucs.scriptPath, inputPath, rawOutputDir, stemMode, ...(words.length ? [wordsPath] : [])],
      device,
      holdCard: device !== 'cpu' && python === config.pipeline.pythonPath,
      work,
      timeoutMs: config.demucs.timeoutMs,
      spawnFn: spawn,
      log: (text) => console.log(`[demucs] ${text}`),
      // Une generation, un entrainement ou une pochette IA en cours : processeur.
    }), firstDevice(work.isCardTaken(), process.env.DEMUCS_DEVICE));
    if (result.code === 'no-demucs') {
      result.error = `Demucs could not be loaded (${result.error ?? 'import failed'}). Run install.sh (or install.bat) again.`;
    }

    if (!result.success || !result.stems) {
      res.status(500).json({ error: result.error || 'Separation failed, unknown reason.' });
      return;
    }

    const keep = (as: string, stems: Record<string, string>, more: Record<string, unknown> = {}) => keptResults.keep(
      as,
      Object.fromEntries(Object.entries(stems).map(([name, file]) => [`${name}.wav`, file])),
      { order: Object.keys(stems), model: result.model, device: result.device, ...more },
    );
    // La voix seule, entiere : c'est elle que la partition demande, sans une seconde separation.
    const isLesser = (stemMode === '2' || stemMode === 'voice') && result.model === LESSER_VOICE_MODEL;
    if (result.voice && !isLesser) keep(keyFor(req.file.buffer, 'voice', []), { vocals: result.voice });
    // Par le modele de secours : servi cette fois, mais refait a la prochaine demande.
    const id = isLesser ? randomUUID() : key;
    keep(id, result.stems, { wordless: result.wordless });
    res.json(answerFrom(id, keptResults.get(id)!, result.elapsedSeconds));
  } catch (error) {
    console.error('[demucs] Separation error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error.' });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// GET /api/demucs/stems/:stagingId/:fileName — sert un stem garde (le nom est verifie par keptResults.file).
router.get('/stems/:stagingId/:fileName', (req: Request, res: Response) => {
  const filePath = keptResults.file(String(req.params.stagingId), String(req.params.fileName));
  if (!filePath) {
    res.status(404).json({ error: 'Stem not found (it may already have been purged).' });
    return;
  }

  res.sendFile(filePath);
});

export default router;
