// routes/loudnorm.ts
//
// Normalisation de loudness (LUFS) via le filtre loudnorm de ffmpeg, en
// DEUX passes pour un resultat precis : une premiere passe mesure les
// vraies caracteristiques du fichier (loudnorm ne peut pas bien corriger
// sans les avoir mesurees au prealable), la seconde applique la
// correction avec ces valeurs mesurees plutot que des estimations.
// Nettement plus fidele qu'une normalisation en une seule passe.
//
// Avant la normalisation, un mastering facultatif (services/mastering.ts) : chaleur
// (saturation douce), harmoniques, tonalite, compression « glue », largeur stereo.
//
// Cibles par plateforme (LUFS integre / crete vraie dBTP), confirmees
// via plusieurs sources independantes recentes (2026) :
//   Spotify -14/-1.0, Apple Music -16/-1.0, YouTube -14/-1.0,
//   Tidal -14/-1.0, Amazon Music -14/-2.0, Deezer -15/-1.0

import { Router, Request, Response } from 'express';
import multer from 'multer';
import { AUDIO_TOOL_TIMEOUT_MS, runTool, toolFailure } from '../services/run-tool.js';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import path from 'path';
import os from 'os';
import { oneLine, runFallbackTool } from '../services/audio-fallback.js';
import { buildMasteringFilter, isMasteringActive, limiterCeiling, parseMasteringSettings } from '../services/mastering.js';

const router = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 250 * 1024 * 1024 } });

interface LoudnormMeasurement {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
  output_i?: string;
}

/** Lance ffmpeg et capture sa sortie stderr complete — c'est la ou
 *  loudnorm ecrit a la fois sa progression ET, en fin de passe
 *  d'analyse, le bloc JSON mesure (ffmpeg n'ecrit jamais de donnees
 *  sur stdout pour un filtre audio, seulement le flux encode lui-meme
 *  si une sortie fichier est demandee). */
async function runFfmpeg(args: string[]): Promise<string> {
  // The loudnorm JSON is at the very end of stderr: keeping its last 200 000 characters is plenty.
  const r = await runTool('ffmpeg', args, { timeoutMs: AUDIO_TOOL_TIMEOUT_MS, keepStderr: 200_000 });
  if (r.code !== 0 || r.timedOut) throw new Error(toolFailure('ffmpeg', r, AUDIO_TOOL_TIMEOUT_MS, 800));
  return r.stderr;
}

/** Extrait le bloc JSON que loudnorm ecrit en fin de passe d'analyse —
 *  entoure d'autres lignes de log ffmpeg, jamais seul sur stderr. */
function extractLoudnormJson(stderr: string): LoudnormMeasurement {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Could not read the loudnorm measurements from the ffmpeg output.');
  }
  return JSON.parse(stderr.slice(start, end + 1));
}

/**
 * The loudness targets asked, each within the range ffmpeg's loudnorm accepts (I -70..-5 LUFS, TP -9..0 dBTP, LRA 1..50 LU),
 * else its default. A plain "|| default" turned a true peak of 0 dBTP into -1.
 */
export function parseLoudnormTargets(body: unknown): { targetI: number; targetTP: number; targetLRA: number } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const pick = (v: unknown, min: number, max: number, fallback: number) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  };
  return {
    targetI: pick(b.targetI, -70, -5, -14),
    targetTP: pick(b.targetTP, -9, 0, -1),
    targetLRA: pick(b.targetLRA, 1, 50, 11),
  };
}

router.post('/normalize', upload.single('audio'), async (req: Request, res: Response) => {
  if (!req.file) {
    res.status(400).json({ error: 'No audio file received (field "audio" expected).' });
    return;
  }

  const { targetI, targetTP, targetLRA } = parseLoudnormTargets(req.body);
  // Mastering facultatif, applique avant la mesure ET avant la correction : la loudness est mesuree sur le son deja masterise.
  const mastering = parseMasteringSettings(req.body);
  const masteringChain = buildMasteringFilter(mastering);
  const chainPrefix = masteringChain ? masteringChain + ',' : '';

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'loudnorm-'));
  const inputPath = path.join(tmpDir, 'input' + path.extname(req.file.originalname || '.wav'));
  const outputPath = path.join(tmpDir, 'output.wav');

  try {
    const fs = await import('fs/promises');
    await fs.writeFile(inputPath, req.file.buffer);

    const viaPython = async (): Promise<{ originalLufs: number; resultLufs: number }> => {
      const out = await runFallbackTool([
        'loudnorm', '--input', inputPath, '--out', outputPath, '--target-i', String(targetI), '--target-tp', String(targetTP),
        '--harmonics', String(mastering.harmonics), '--warmth', String(mastering.warmth), '--tone', String(mastering.tone),
        '--glue', String(mastering.glue), '--width', String(mastering.width),
      ]);
      const info = JSON.parse(out.trim().split('\n').pop() ?? '{}') as { original?: number | null; result?: number };
      return { originalLufs: info.original ?? NaN, resultLufs: info.result ?? targetI };
    };

    const viaFfmpeg = async (): Promise<{ originalLufs: number; resultLufs: number }> => {
      // Passe 1 : mesure, aucun fichier de sortie reel (-f null -).
      const analysisArgs = [
        '-i', inputPath,
        '-af', `${chainPrefix}loudnorm=I=${targetI}:TP=${targetTP}:LRA=${targetLRA}:print_format=json`,
        '-f', 'null', '-',
      ];
      const analysisOutput = await runFfmpeg(analysisArgs);
      const measured = extractLoudnormJson(analysisOutput);

      // Passe 2 : application, avec les valeurs reellement mesurees et
      // linear=true — une correction lineaire simple plutot qu'un
      // limiteur dynamique, coherente avec l'objectif de preserver le
      // caractere du mix plutot que de l'ecraser.
      const applyArgs = [
        '-i', inputPath,
        '-af', [
          `${chainPrefix}loudnorm=I=${targetI}:TP=${targetTP}:LRA=${targetLRA}`,
          `measured_I=${measured.input_i}`,
          `measured_TP=${measured.input_tp}`,
          `measured_LRA=${measured.input_lra}`,
          `measured_thresh=${measured.input_thresh}`,
          `offset=${measured.target_offset}`,
          'linear=true',
          'print_format=json',
        ].join(':') + (isMasteringActive(mastering)
          // loudnorm sort a 192 kHz : on revient a 48 kHz puis un limiteur tient le plafond de crete choisi apres la saturation.
          ? `,aresample=48000,alimiter=limit=${limiterCeiling(targetTP).toFixed(4)}:level=disabled`
          : ''),
        '-ar', '48000',
        '-y', outputPath,
      ];
      const applyOutput = await runFfmpeg(applyArgs);

      // Niveaux mesures, renvoyes en en-tetes : l'ecoute avant/apres s'en sert pour comparer a volume egal. L'original est mesure tel quel
      // (avec un mastering, la passe 1 a deja traite le son : une passe de plus est necessaire).
      let originalLufs = parseFloat(measured.input_i);
      if (isMasteringActive(mastering)) {
        try {
          originalLufs = parseFloat(extractLoudnormJson(await runFfmpeg(['-i', inputPath, '-af', 'loudnorm=I=-14:TP=-1:LRA=11:print_format=json', '-f', 'null', '-'])).input_i);
        } catch { originalLufs = NaN; }
      }
      let resultLufs = targetI;
      try {
        const out = parseFloat(extractLoudnormJson(applyOutput).output_i ?? '');
        if (Number.isFinite(out)) resultLufs = out;
      } catch { /* la cible est une bonne valeur de remplacement */ }
      return { originalLufs, resultLufs };
    };

    // ffmpeg first; when it cannot run (Windows Smart App Control can refuse its DLLs) the engine's Python does the same job.
    let originalLufs: number;
    let resultLufs: number;
    try {
      ({ originalLufs, resultLufs } = await viaFfmpeg());
    } catch (ffmpegError) {
      console.warn(`[loudnorm] ffmpeg failed (${oneLine(ffmpegError)}); using the engine's Python instead.`);
      try {
        ({ originalLufs, resultLufs } = await viaPython());
      } catch (pythonError) {
        throw new Error(`${oneLine(ffmpegError)} | ${oneLine(pythonError)}`);
      }
    }

    if (!existsSync(outputPath)) {
      res.status(500).json({ error: 'ffmpeg finished without error but the output file was not found.' });
      return;
    }

    if (Number.isFinite(originalLufs)) res.setHeader('X-Original-LUFS', originalLufs.toFixed(1));
    if (Number.isFinite(resultLufs)) res.setHeader('X-Result-LUFS', resultLufs.toFixed(1));
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Disposition', 'attachment; filename="normalized.wav"');
    res.sendFile(outputPath, (err) => {
      rmSync(tmpDir, { recursive: true, force: true });
      if (err) console.error('[loudnorm] Erreur envoi fichier:', err);
    });
  } catch (error) {
    rmSync(tmpDir, { recursive: true, force: true });
    console.error('[loudnorm] Normalization error:', error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'Internal error.' });
  }
});

export default router;
