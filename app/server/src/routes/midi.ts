// routes/midi.ts
//
// Conversion audio -> MIDI via basic-pitch, avec le Python du moteur, puis les
// anciens environnements s'ils existent encore (mise a jour par simple git pull :
// voir config/basicPitchPython.ts). Appel PONCTUEL — spawn, attente, resultat, fin — pas de
// processus persistant a gerer contrairement a pipeline-manager.ts.
//
// Remplace la tentative precedente (conversion dans le navigateur via
// TensorFlow.js), abandonnee suite a l'echec de compilation de shader
// WebGL sur cette configuration : le repli CPU en JavaScript prenait
// plus de 50 minutes pour 19 secondes de musique. L'inference native
// via ONNX cote serveur devrait etre nettement plus rapide.

import { Router, Request, Response } from 'express';
import multer from 'multer';
import { spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import path from 'path';
import os from 'os';
import { config } from '../config/index.js';
import { keptResults } from '../services/kept-audio-results.js';
import { keyOf } from '../services/kept-results.js';
import { basicPitchPythons, convertWithFallback, type ConvertResult } from '../config/basicPitchPython.js';

const router = Router();

/** Changer ce nombre quand la conversion change : les fichiers gardes ne valent plus. */
const VERSION = 'midi-1';
const MIDI_FILE = 'conversion.mid';

// Fichier temporaire en memoire, jamais ecrit sur disque avant qu'on le
// place nous-memes dans un dossier temporaire dedie — evite de polluer un
// dossier d'upload partage avec des fichiers ephemeres.
// 50 Mo etait insuffisant : un WAV PCM brut non compresse pour un morceau
// de 5 minutes en stereo 44100 Hz 16 bits pese deja ~107 Mo (duree_s *
// 44100 * 2 canaux * 2 octets). 250 Mo couvre confortablement un morceau
// de ~10 minutes, largement au-dela de ce que produit une generation.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 250 * 1024 * 1024 } });

/** Lance le script Python dans le venv isole, avec timeout. Retourne le
 *  JSON qu'il ecrit sur stdout (voir basic_pitch_convert.py — contrat
 *  strict, une seule ligne JSON, jamais du texte libre). */
function runConversion(python: string, inputPath: string, outputPath: string, isVoice: boolean): Promise<ConvertResult> {
  return new Promise((resolve, reject) => {
    const proc = spawn(python, [config.basicPitch.scriptPath, inputPath, outputPath, ...(isVoice ? ['--voice'] : [])], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    proc.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    // stderr = progression/diagnostic (voir le script), on le relaie tel
    // quel dans les logs serveur sans bloquer sur son contenu.
    proc.stderr.on('data', (chunk) => { console.log(`[basic-pitch] ${chunk.toString().trim()}`); });

    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Conversion interrupted after ${config.basicPitch.timeoutMs / 1000}s (timeout).`));
    }, config.basicPitch.timeoutMs);

    proc.on('close', () => {
      clearTimeout(timeout);
      const line = stdout.trim().split('\n').pop() || '';
      try {
        resolve(JSON.parse(line) as ConvertResult);
      } catch {
        // Fin sans la ligne JSON (plantage) : l'environnement suivant est essaye.
        resolve({ success: false, code: 'no-output', error: `Unexpected output from the conversion script: ${stdout.slice(0, 500)}` });
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

router.post('/convert', upload.single('audio'), async (req: Request, res: Response) => {
  if (!req.file) {
    res.status(400).json({ error: 'No audio file received (field "audio" expected).' });
    return;
  }

  // The vocals stem: what the instruments leave in it is far fainter than the singing, and not written.
  const isVoice = req.body?.voice === '1';
  const send = (file: string) => {
    res.setHeader('Content-Type', 'audio/midi');
    res.setHeader('Content-Disposition', 'attachment; filename="conversion.mid"');
    res.sendFile(file, (err) => { if (err) console.error('[basic-pitch] Erreur envoi fichier MIDI:', err); });
  };
  const key = keyOf(req.file.buffer, VERSION, isVoice ? 'voice' : 'any');
  const already = keptResults.get(key) && keptResults.file(key, MIDI_FILE);
  if (already) {
    console.log('[basic-pitch] deja converti : le MIDI garde ressert');
    send(already);
    return;
  }

  // Dossier temporaire dedie a CETTE requete — nettoye systematiquement
  // en fin de traitement (succes ou echec), jamais laisse trainer.
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'basic-pitch-'));
  const inputPath = path.join(tmpDir, 'input' + path.extname(req.file.originalname || '.wav'));
  const outputPath = path.join(tmpDir, 'output.mid');

  try {
    const fs = await import('fs/promises');
    await fs.writeFile(inputPath, req.file.buffer);

    const pythons = basicPitchPythons(config.basicPitch.serverDir, config.pipeline.pythonPath, process.env.BASIC_PITCH_PYTHON_PATH, existsSync);
    const result = await convertWithFallback(pythons, (python) => runConversion(python, inputPath, outputPath, isVoice));
    if (result.code === 'no-basic-pitch') {
      result.error = `basic-pitch could not be loaded (${result.error ?? 'import failed'}). Run install.sh (or install.bat) again.`;
    }

    if (!result.success) {
      res.status(500).json({ error: result.error || 'Conversion failed, unknown reason.' });
      return;
    }

    if (result.noteCount === 0) {
      res.status(200).json({ warning: result.warning, noteCount: 0 });
      return;
    }

    if (!existsSync(outputPath)) {
      res.status(500).json({ error: 'The script reported success but the MIDI file was not found.' });
      return;
    }

    keptResults.keep(key, { [MIDI_FILE]: outputPath }, { noteCount: result.noteCount });
    send(keptResults.file(key, MIDI_FILE)!);
  } catch (error) {
    console.error('[basic-pitch] Conversion error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error.' });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

export default router;
