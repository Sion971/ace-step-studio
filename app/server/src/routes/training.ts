import { engineFolder } from '../services/engine-folder.js';
import { trainingRunner, TrainingParams } from '../services/training-runner.js';
import { pipelineManager } from '../services/pipeline-manager.js';
import { bringEngineBack } from '../services/engine-return.js';

import { Router, Request, Response } from 'express';
import { receiveUpload } from '../middleware/receive-upload.js';
import { refuseIfNotText } from '../middleware/text-fields.js';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import {
  applyDatasetSettings, currentDataset, datasetSample, describeTensors, editDatasetSample, labelDataset, loadDataset, preprocessDataset, saveDataset,
} from '../services/engine-dataset.js';
import { parseDatasetSettings } from '../services/dataset-settings.js';
import { engineDownMessage, engineErrorMessage, engineErrorStatus } from '../services/engine-error.js';
import { DEFAULT_DATASET, safeDatasetFileName } from '../../../shared/dataset-name.js';
import { healDatasetAudioPaths } from '../services/dataset-paths.js';
import { decodedName, keepDescriptions, keepSong } from '../services/training-files.js';
import { noRoomFor, preparedBytes, trainingBytes } from '../services/disk-space.js';
import { exportLora, isCheckpointOf, LoraExportError } from '../services/lora-export.js';
import { recordTrainingStart } from '../services/training-info.js';
import { config } from '../config/index.js';
import { resolvePythonPath } from '../services/acestep.js';
import { trainingAudioRoots, isServableTrainingAudio, TRAINING_AUDIO_MIME } from '../services/training-audio-path.js';
import multer from 'multer';
import path from 'path';
import { existsSync, readdirSync, statSync, readFileSync } from 'fs';

import { mkdir, writeFile } from 'fs/promises';
import { getAudioDuration } from '../services/audio-duration.js';
import { randomUUID } from 'crypto';
import { benchmarkRunner } from '../services/benchmark-instance.js';
import { aiCover } from '../services/ai-cover.js';
import { work } from '../services/work.js';

const router = Router();

/** The lengths of the files of a folder, four at a time. */
async function durationsOf(files: string[]): Promise<number[]> {
  const lengths: number[] = [];
  for (let i = 0; i < files.length; i += 4) lengths.push(...await Promise.all(files.slice(i, i + 4).map((f) => getAudioDuration(f))));
  return lengths;
}

/** Error text for the browser: a clear sentence when the engine is simply stopped (training), the engine's own text otherwise. */
function trainingErrorMessage(error: unknown, fallback: string): string {
  return engineDownMessage(error) ?? engineErrorMessage(error, fallback);
}

/** The engine is stopped to free the VRAM while a LoRA trains: bring it back once the run is over. */
function restartEngineAfterTraining(why: string): void {
  if (trainingRunner.isRunning()) return; // another run was started in the meantime
  console.log(`[Training] Restarting the engine (${why})`);
  bringEngineBack().catch((err) => console.warn('[Training] Engine restart failed:', err));
}

/** The name given to a dataset, as a file or a folder of the datasets folder and nothing else. */
function datasetFileName(given: unknown, fallback = DEFAULT_DATASET): string {
  return (typeof given === 'string' && safeDatasetFileName(given)) || fallback;
}

// --- Audio upload via multer disk storage ---
const AUDIO_EXTENSIONS = ['.wav', '.mp3', '.flac', '.ogg', '.opus'];

const audioStorage = multer.diskStorage({
  destination: async (_req: Request, _file, cb) => {
    const datasetName = datasetFileName(_req.body?.datasetName, 'default');
    const dest = path.join(config.datasets.uploadsDir, datasetName);
    try {
      await mkdir(dest, { recursive: true });
      cb(null, dest);
    } catch (err) {
      cb(err as Error, dest);
    }
  },
  // Its own name once whole (keepSong): until then, not a name that a scan would take for a song.
  filename: (_req, _file, cb) => cb(null, `.upload-${randomUUID()}.tmp`),
});

const receiveSongs = receiveUpload((limits) => multer({
  storage: audioStorage,
  limits,
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (AUDIO_EXTENSIONS.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${ext}. Allowed: ${AUDIO_EXTENSIONS.join(', ')}`));
    }
  },
}).array('audio', 50), 200);

/** What was written about the songs and not saved is only in the engine: before the file is built again, it writes it. */
async function writeHeldDataset(jsonPath: string, name: string): Promise<void> {
  if (!existsSync(jsonPath)) return;
  try {
    const { datasetPath } = await currentDataset();
    if (datasetPath && path.resolve(engineFolder(), datasetPath) === path.resolve(jsonPath)) await saveDataset(jsonPath, name);
  } catch { /* the engine is stopped, or holds none: the file is all there is */ }
}

// ================== NEW ROUTES ==================

// POST /api/training/upload-audio — Upload audio files for a dataset
router.post('/upload-audio', authMiddleware, receiveSongs, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const files = req.files as Express.Multer.File[];
    if (!files || files.length === 0) {
      res.status(400).json({ error: 'No audio files uploaded' });
      return;
    }

    const datasetName = datasetFileName(req.body?.datasetName, 'default');
    const uploadDir = path.join(config.datasets.uploadsDir, datasetName);

    const kept: Array<{ filename: string; originalName: string; size: number; path: string }> = [];
    for (const f of files) {
      const originalName = decodedName(f.originalname);
      const filename = await keepSong(f.path, f.destination, f.originalname);
      kept.push({ filename, originalName, size: f.size, path: path.join(f.destination, filename) });
    }

    res.json({
      files: kept,
      uploadDir,
      count: files.length,
    });
  } catch (error) {
    console.error('[Training] Upload audio error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Upload failed') });
  }
});

// POST /api/training/build-dataset — Scan audio directory + create dataset JSON
router.post('/build-dataset', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      customTag = '',
      tagPosition = 'prepend',
      allInstrumental = true,
      sourceDir,
    } = req.body;

    const datasetName = datasetFileName(req.body.datasetName);
    if (sourceDir && typeof sourceDir !== 'string') {
      res.status(400).json({ error: 'sourceDir must be the path of a folder' });
      return;
    }

    // `sourceDir` (renvoyé par /scan-directory) permet de construire un dataset
    // depuis n'importe quel dossier, sans copier les fichiers dans uploads/.
    // Sans lui, on retombe sur le dossier des fichiers importés.
    const audioDir = sourceDir
      ? (path.isAbsolute(sourceDir) ? sourceDir : path.resolve(engineFolder(), sourceDir))
      : path.join(config.datasets.uploadsDir, datasetName);

    if (!existsSync(audioDir)) {
      res.status(400).json({ error: `Audio directory not found: ${audioDir}` });
      return;
    }

    // Scan for audio files
    const entries = readdirSync(audioDir);
    const audioFiles = entries.filter(f => AUDIO_EXTENSIONS.includes(path.extname(f).toLowerCase()));
    if (audioFiles.length === 0) {
      res.status(400).json({ error: 'No audio files found in directory' });
      return;
    }
    await mkdir(config.datasets.dir, { recursive: true });
    const jsonPath = path.join(config.datasets.dir, `${datasetName}.json`);
    await writeHeldDataset(jsonPath, datasetName);

    // Build samples in the engine's format
    const durations = await durationsOf(audioFiles.map((f) => path.join(audioDir, f)));
    const { samples, genreRatio } = await keepDescriptions(jsonPath, audioFiles.map((filename, i) => {
      const audioPath = path.join(audioDir, filename);
      const duration = durations[i];
      const baseName = path.basename(filename, path.extname(filename));

      // Check for companion .txt lyrics file
      let rawLyrics = '';
      const lyricsPath = path.join(audioDir, `${baseName}.txt`);
      if (existsSync(lyricsPath)) {
        try {
          rawLyrics = readFileSync(lyricsPath, 'utf-8').trim();
        } catch { /* ignore */ }
      }

      // As in the engine (scan.py): a song with its text file is sung, the box is for the others.
      const isInstrumental = !rawLyrics && Boolean(allInstrumental);

      return {
        id: randomUUID().slice(0, 8),
        audio_path: audioPath,
        filename,
        caption: '',
        genre: '',
        lyrics: rawLyrics || '[Instrumental]',
        raw_lyrics: rawLyrics,
        formatted_lyrics: '',
        bpm: null as number | null,
        keyscale: '',
        timesignature: '',
        duration,
        language: isInstrumental ? 'instrumental' : 'unknown',
        is_instrumental: isInstrumental,
        custom_tag: customTag,
        labeled: false,
        prompt_override: null as string | null,
      };
    }));

    // Build dataset JSON
    const dataset = {
      metadata: {
        name: datasetName,
        custom_tag: customTag,
        tag_position: tagPosition,
        created_at: new Date().toISOString(),
        num_samples: samples.length,
        all_instrumental: allInstrumental,
        genre_ratio: genreRatio,
      },
      samples,
    };

    // Save JSON to datasets dir
    await writeFile(jsonPath, JSON.stringify(dataset, null, 2), 'utf-8');

    // Now load it in the engine, for the preview and the labels
    try {
      res.json({ ...(await loadDataset(jsonPath)), sampleCount: samples.length, datasetPath: jsonPath });
    } catch (engineError) {
      // The engine may not be running — still return dataset info
      console.warn('[Training] The engine did not load the dataset, returning the file only:', engineError);
      res.json({
        status: `Dataset saved (${samples.length} samples). The engine is not running (it is stopped while a LoRA trains), so there is no preview.`,
        dataframe: null,
        sampleCount: samples.length,
        sample: samples.length > 0 ? {
          index: 0,
          audio: null,
          filename: samples[0].filename,
          caption: samples[0].caption,
          genre: samples[0].genre,
          promptOverride: null,
          lyrics: samples[0].lyrics,
          bpm: samples[0].bpm,
          key: samples[0].keyscale,
          timeSignature: samples[0].timesignature,
          duration: samples[0].duration,
          language: samples[0].language,
          instrumental: samples[0].is_instrumental,
          rawLyrics: samples[0].raw_lyrics,
        } : null,
        settings: {
          datasetName,
          customTag,
          tagPosition,
          allInstrumental,
          genreRatio,
        },
        datasetPath: jsonPath,
      });
    }
  } catch (error) {
    console.error('[Training] Build dataset error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to build dataset') });
  }
});

// GET /api/training/audio — Proxy audio files from datasets directory
// Les balises <audio> et <img> ne peuvent pas envoyer d'en-tête Authorization :
// on accepte donc le token en query string, uniquement pour cette route.
router.get('/audio', (req, _res, next) => {
  if (req.query.token && !req.headers.authorization) {
    req.headers.authorization = `Bearer ${req.query.token}`;
  }
  next();
}, authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    let filePath: string;
    const aceStepDir = engineFolder();
    if (refuseIfNotText(res, { path: req.query.path, file: req.query.file })) return;

    if (req.query.path) {
      filePath = req.query.path as string;
    } else if (req.query.file) {
      // Relative path within datasets dir
      filePath = path.join(config.datasets.dir, req.query.file as string);
    } else {
      res.status(400).json({ error: 'path or file parameter required' });
      return;
    }

// Protection contre la traversée de chemin, et seulement des fichiers audio.
    // Gradio copie les fichiers uploadés dans <studio>/temp/gradio/, soit un
    // niveau au-dessus d'ACE-Step-1.5 : ces racines sont autorisées.
    const resolved = path.resolve(filePath);
    const allowedRoots = trainingAudioRoots(aceStepDir);

    if (!isServableTrainingAudio(resolved, allowedRoots)) {
      console.warn(`[Training] Accès refusé : ${resolved}`);
      res.status(403).json({ error: 'Access denied: not an audio file of the Studio folders' });
      return;
    }

    if (!existsSync(resolved)) {
      res.status(404).json({ error: 'Audio file not found' });
      return;
    }

    res.setHeader('Content-Type', TRAINING_AUDIO_MIME[path.extname(resolved).toLowerCase()]);
    res.sendFile(resolved);
  } catch (error) {
    console.error('[Training] Audio proxy error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to serve audio') });
  }
});

// POST /api/training/preprocess — Convertit le dataset en tenseurs via le moteur
router.post('/preprocess', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { datasetPath, outputDir } = req.body;
    if (!datasetPath) {
      res.status(400).json({ error: 'datasetPath is required' });
      return;
    }

    const aceStepDir = engineFolder();
    // Chemins audio périmés (dataset copié d'ailleurs) : corrigés dans le JSON avant le prétraitement.
    if (typeof datasetPath === 'string') {
      await healDatasetAudioPaths(
        path.isAbsolute(datasetPath) ? datasetPath : path.resolve(aceStepDir, datasetPath),
        { datasetsDir: config.datasets.dir, uploadsDir: config.datasets.uploadsDir, baseDir: aceStepDir },
      );
    }
    // Chemin relatif : resolu depuis ACE-Step-1.5, comme le fait le moteur (son cwd).
    const resolvedOutput = outputDir
      ? (path.isAbsolute(outputDir) ? outputDir : path.resolve(aceStepDir, outputDir))
      : path.join(config.datasets.dir, 'preprocessed_tensors');
    const noRoom = noRoomFor(preparedBytes(path.resolve(aceStepDir, String(datasetPath))), resolvedOutput);
    if (noRoom) {
      res.status(507).json(noRoom);
      return;
    }
    await mkdir(resolvedOutput, { recursive: true });

    // Le pretraitement passe par le moteur deja demarre, comme l'etiquetage et la sauvegarde : pas de second python.exe
    // (Smart App Control pouvait le refuser : "spawn UNKNOWN"), pas de second modele en memoire sur une carte de 8 Go.
    // Le moteur relit le fichier du dataset, apres y avoir ecrit ce qu'il en tenait sans l'avoir enregistre.
    const { status: message, left_out: leftOut = [], cut = [], undescribed = [], no_language: noLanguage = [], wordless = [] } = await preprocessDataset(datasetPath, resolvedOutput, req.body.mode === 'LoKr' ? 'LoKr' : 'LoRA');
    if (message.startsWith('\u274c')) {
      console.error('[Training] Preprocess failed:', message);
      res.status(500).json({ error: `Preprocessing failed: ${message}` });
      return;
    }
    // Le moteur commence son message par un coche meme quand aucun echantillon n'a reussi ("Preprocessed 0/1").
    const counts = /Preprocessed (\d+)\/(\d+)/.exec(message);
    if (counts && Number(counts[1]) === 0) {
      console.error('[Training] Preprocess: aucun echantillon traite -', message);
      res.status(500).json({ error: `Preprocessing failed: ${message}. The cause is in the server console.` });
      return;
    }
    res.json({ status: 'Preprocessing complete', message, leftOut, cut, undescribed, noLanguage, wordless, outputDir: resolvedOutput });
  } catch (error) {
    console.error('[Training] Preprocess error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Preprocessing failed') });
  }
});

// POST /api/training/scan-directory — Scan a directory for audio files (Node.js implementation)
router.post('/scan-directory', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      audioDir,
      allInstrumental = true, // the name, tag and tag position go to build-dataset, which writes the file
    } = req.body;

    if (!audioDir || typeof audioDir !== 'string') {
      res.status(400).json({ error: 'audioDir is required' });
      return;
    }

    // Resolve path — if relative, resolve from ACE-Step dir
    const aceStepDir = engineFolder();
    const resolvedDir = path.isAbsolute(audioDir)
      ? audioDir
      : path.resolve(aceStepDir, audioDir);

    if (!existsSync(resolvedDir)) {
      res.status(400).json({ error: `Directory not found: ${audioDir}` });
      return;
    }

    // Scan for audio files
    const entries = readdirSync(resolvedDir);
    const audioFiles = entries.filter(f => AUDIO_EXTENSIONS.includes(path.extname(f).toLowerCase()));
    if (audioFiles.length === 0) {
      res.status(400).json({ error: 'No audio files found in directory' });
      return;
    }

    // Build table data matching the engine's table: [#, Filename, Duration, Lyrics, Labeled, BPM, Key, Caption]
    const tableHeaders = ['#', 'Filename', 'Duration', 'Lyrics', 'Labeled', 'BPM', 'Key', 'Caption'];
    const durations = await durationsOf(audioFiles.map((f) => path.join(resolvedDir, f)));
    const tableData = audioFiles.map((filename, i) => {
      const duration = durations[i];
      const baseName = path.basename(filename, path.extname(filename));

      // Check for companion .txt lyrics file
      let lyrics = allInstrumental ? '[Instrumental]' : '';
      const lyricsPath = path.join(resolvedDir, `${baseName}.txt`);
      if (existsSync(lyricsPath)) {
        try {
          lyrics = readFileSync(lyricsPath, 'utf-8').trim().slice(0, 50) + '...';
        } catch { /* ignore */ }
      }

      return [i + 1, filename, `${duration}s`, lyrics, '❌', '', '', ''];
    });

    res.json({
      status: `Found ${audioFiles.length} audio files`,
      dataframe: {
        headers: tableHeaders,
        data: tableData,
      },
      sampleCount: audioFiles.length,
      audioDir: resolvedDir,
    });
  } catch (error) {
    console.error('[Training] Scan directory error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to scan directory') });
  }
});

// POST /api/training/auto-label — Auto-label dataset samples
// (the engine needs its models, the language model included; it says so in the status otherwise)
router.post('/auto-label', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      skipMetas = false,
      formatLyrics = false,
      transcribeLyrics = false,
      onlyUnlabeled = false,
    } = req.body;

    const { table, status } = await labelDataset({ skipMetas, formatLyrics, transcribeLyrics, onlyUnlabeled });
    res.json({ dataframe: table, status });
  } catch (error) {
    console.error('[Training] Auto-label error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Auto-label failed') });
  }
});

// GET /api/training/lora-checkpoints — List LoRA training checkpoints in output dir
router.get('/lora-checkpoints', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (refuseIfNotText(res, { dir: req.query.dir })) return;
    const outputDir = (req.query.dir as string) || './lora_output';
    const aceStepDir = engineFolder();
    const resolvedDir = path.isAbsolute(outputDir)
      ? outputDir
      : path.resolve(aceStepDir, outputDir);

    if (!existsSync(resolvedDir)) {
      res.json({ checkpoints: [] });
      return;
    }

    const checkpointsDir = path.join(resolvedDir, 'checkpoints');
    const checkpoints: string[] = [];

    if (existsSync(checkpointsDir)) {
      const cpEntries = readdirSync(checkpointsDir);
      cpEntries.forEach(e => {
        if (statSync(path.join(checkpointsDir, e), { throwIfNoEntry: false })?.isDirectory()) {
          checkpoints.push(path.join(checkpointsDir, e));
        }
      });
    }

    // Also check for "final" directory
    const finalDir = path.join(resolvedDir, 'final');
    if (existsSync(finalDir)) {
      checkpoints.push(finalDir);
    }

    res.json({ checkpoints, outputDir: resolvedDir });
  } catch (error) {
    console.error('[Training] List LoRA checkpoints error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to list checkpoints') });
  }
});

// ================== EXISTING ROUTES ==================

// POST /api/training/load-dataset — Load an existing dataset JSON for preprocessing
router.post('/load-dataset', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { datasetPath } = req.body;
    if (!datasetPath || typeof datasetPath !== 'string') {
      res.status(400).json({ error: 'datasetPath is required' });
      return;
    }
    // Reject path traversal
    if (datasetPath.includes('..')) {
      res.status(400).json({ error: 'Invalid path' });
      return;
    }

    const aceDir = engineFolder();
    const datasetFile = path.isAbsolute(datasetPath) ? datasetPath : path.resolve(aceDir, datasetPath);
    if (!existsSync(datasetFile)) {
      res.status(404).json({
        error: `Dataset file not found: ${datasetFile}. Create one with "Upload and create", or enter the path of an existing .json file.`,
      });
      return;
    }

    // Dataset copié d'une autre installation ou machine : chemins audio absolus périmés
    // (l'aperçu n'aurait pas de lecteur, le prétraitement échouerait). Corrigés dans le JSON.
    const healed = await healDatasetAudioPaths(
      datasetFile,
      { datasetsDir: config.datasets.dir, uploadsDir: config.datasets.uploadsDir, baseDir: aceDir },
    );
    if (healed.repaired > 0) {
      console.log(`[Training] ${healed.repaired}/${healed.missing} chemin(s) audio corrigé(s) dans ${datasetPath} (sauvegarde : ${healed.backupPath})`);
    }
    if (healed.unresolved > 0) {
      console.warn(`[Training] ${healed.unresolved} fichier(s) audio introuvable(s) dans ${datasetPath}`);
    }

    res.json(await loadDataset(datasetPath));
  } catch (error) {
    console.error('[Training] Load dataset error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to load dataset') });
  }
});

// GET /api/training/current-dataset — the dataset the engine holds, for a Train tab that comes back
router.get('/current-dataset', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(await currentDataset());
  } catch (error) {
    // No console error: the tab asks each time it opens, the engine being stopped or not.
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to read the current dataset') });
  }
});

// GET /api/training/sample-preview — Get preview data for a specific sample
router.get('/sample-preview', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const idx = parseInt(req.query.idx as string) || 0;
    res.json(await datasetSample(idx));
  } catch (error) {
    console.error('[Training] Sample preview error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to get sample preview') });
  }
});

// POST /api/training/save-sample — Save edits to a dataset sample
router.post('/save-sample', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { sampleIdx, caption, genre, promptOverride, lyrics, bpm, key, timeSignature, language, instrumental } = req.body;
    if (refuseIfNotText(res, { caption, genre, promptOverride, lyrics, key, timeSignature, language })) return;
    if (sampleIdx != null && (!Number.isInteger(sampleIdx) || sampleIdx < 0)) {
      res.status(400).json({ error: 'sampleIdx must be the number of a sample' });
      return;
    }

    const { table, status } = await editDatasetSample(sampleIdx ?? 0, {
      caption: caption ?? '',
      genre: genre ?? '',
      prompt_override: promptOverride ?? 'Use Global Ratio',
      lyrics: lyrics ?? '',
      bpm: bpm ?? null,
      key_scale: key ?? '',
      time_signature: timeSignature ?? '',
      language: language ?? 'instrumental',
      instrumental: instrumental ?? true,
    });
    res.json({ dataframe: table, status });
  } catch (error) {
    console.error('[Training] Save sample error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to save sample edit') });
  }
});

// POST /api/training/update-settings — Appliquer les réglages du dataset (étiquette d'activation, position, « tout
// instrumental », ratio de genre) au dataset que tient le moteur : save-dataset écrit cet état tel quel.
// Sans dataset chargé, il n'y a rien à mettre à jour.
router.post('/update-settings', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const settings = parseDatasetSettings(req.body);
    if ('error' in settings) {
      res.status(400).json({ error: settings.error });
      return;
    }

    await applyDatasetSettings(settings);
    res.json({ success: true, applied: settings });
  } catch (error) {
    console.error('[Training] Update settings error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to update settings') });
  }
});

// POST /api/training/save-dataset — Save the dataset to a JSON file
router.post('/save-dataset', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { savePath, datasetName } = req.body;
    if (refuseIfNotText(res, { savePath, datasetName })) return;
    const asked = (typeof savePath === 'string' && savePath.trim()) || `./datasets/${datasetFileName(datasetName)}.json`;
    const resolvedPath = /\.json$/i.test(asked) ? asked : `${asked}.json`; // as the engine writes it

    // Le moteur tient le dataset, avec les étiquettes qui n'existent qu'en mémoire : c'est lui qui écrit le fichier.
    res.json({ status: await saveDataset(resolvedPath, datasetName ?? DEFAULT_DATASET), path: resolvedPath });
  } catch (error) {
    console.error('[Training] Save dataset error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to save dataset') });
  }
});

// POST /api/training/load-tensors — Load preprocessed tensors for training
router.post('/load-tensors', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { tensorDir } = req.body;
    if (refuseIfNotText(res, { tensorDir })) return;
    res.json({ status: await describeTensors(tensorDir ?? './datasets/preprocessed_tensors') });
  } catch (error) {
    console.error('[Training] Load tensors error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to load training dataset') });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// POST /api/training/start — lance l'entraînement
// ═══════════════════════════════════════════════════════════════════════════
/** A start is under way: it stops the engine first, which takes seconds. A second one sent meanwhile would stop it again. */
let isStarting = false;
router.post('/start', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  if (isStarting || trainingRunner.isRunning()) {
    res.status(409).json({ error: 'A training run is already in progress', code: 'training_running' });
    return;
  }
  isStarting = true;
  try {
    // A training stops the engine: the songs a running benchmark has still to play would fail one after the other.
    if (benchmarkRunner.isRunning()) {
      res.status(409).json({ error: 'A benchmark is running (Tools tab): stop it or let it end before training.', code: 'benchmark_running' });
      return;
    }

    // It would stop the engine under them: the song, the analysis or the dataset would be lost.
    const isEngineWorking = () => work.has('song') || work.has('engine');
    const refuse = () => res.status(409).json({
      error: 'The engine is working (a song, an analysis or a dataset being prepared): let it end before training.', code: 'engine_working',
    });
    if (isEngineWorking()) {
      refuse();
      return;
    }
    // Before anything is stopped for it.
    const params = req.body as TrainingParams;
    const aceStepDir = engineFolder();
    const resume = params.resumeCheckpoint;
    if (resume && !isCheckpointOf(path.resolve(aceStepDir, resume), params.adapterType === 'lokr' ? 'lokr' : 'lora')) {
      res.status(400).json({ error: `Nothing to resume from in ${resume}: no ${params.adapterType === 'lokr' ? 'LoKr' : 'LoRA'} checkpoint there.`, code: 'resume_checkpoint' });
      return;
    }
    const noRoom = noRoomFor(
      trainingBytes(params, path.resolve(aceStepDir, params.checkpointDir ?? './checkpoints')), path.resolve(aceStepDir, params.outputDir ?? './lora_output'),
    );
    if (noRoom) {
      res.status(507).json(noRoom);
      return;
    }
    // The AI cover keeps its model on the card for a while; stems and Whisper give it back when they end.
    if (work.isCardHeld()) await work.until(() => !work.isCardHeld(), 2 * 60_000);
    if (isEngineWorking()) {
      refuse();
      return;
    }
    aiCover.shutdown();

    const pythonPath = resolvePythonPath(aceStepDir);

    // Libération de la VRAM : le moteur garde le DiT résident (~6,8 Go).
    // Sur une carte 8 Go, l'entraînement ne passe pas sans l'arrêter.
    let pipelineStopped = false;
    if (params.freeVram !== false) {
      try {
        await pipelineManager.stopForTraining();
        pipelineStopped = true;
      } catch (err) {
        console.warn('[Training] Arrêt du pipeline impossible :', err);
      }
    }

    // What this run is (trigger word, base model, adapter): kept so that the export can list the LoRA with it.
    try {
      recordTrainingStart(params, aceStepDir);
    } catch (infoError) {
      console.warn('[Training] Could not record the training details:', infoError);
    }

    try {
      trainingRunner.start(params, pythonPath, aceStepDir);
    } catch (startError) {
      if (pipelineStopped) restartEngineAfterTraining('training could not start');
      throw startError;
    }
    // Stopped (or finished, or failed): the engine comes back by itself, no button to remember.
    if (pipelineStopped) trainingRunner.onFinish(() => restartEngineAfterTraining('training ended'));

    res.json({
      status: 'started',
      pipelineStopped,
      command: `train.py ${trainingRunner.buildArgs(params).join(' ')}`,
    });
  } catch (error) {
    console.error('[Training] Start error:', error);
    res.status(500).json({
      error: trainingErrorMessage(error, 'Failed to start training'),
    });
  } finally {
    isStarting = false;
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// POST /api/training/stop — arrêt propre (SIGTERM puis SIGKILL après 8 s)
// ═══════════════════════════════════════════════════════════════════════════
router.post('/stop', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const stopped = trainingRunner.stop();
    res.json({
      status: stopped ? 'Arrêt demandé' : 'Aucun entraînement en cours',
      stopped,
    });
  } catch (error) {
    console.error('[Training] Stop error:', error);
    res.status(500).json({
      error: trainingErrorMessage(error, 'Failed to stop training'),
    });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// POST /api/training/pause — stops after the current epoch with a checkpoint to resume from
// ═══════════════════════════════════════════════════════════════════════════
router.post('/pause', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const paused = trainingRunner.pause();
    res.json({ status: paused ? 'Pause requested' : 'No training run to pause', paused });
  } catch (error) {
    console.error('[Training] Pause error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to pause training') });
  }
});

// GET /api/training/status — état courant (polling depuis le front)
router.get('/status', authMiddleware, (_req: AuthenticatedRequest, res: Response) => {
  res.json(trainingRunner.getStatus());
});

// POST /api/training/restart-pipeline — relance le moteur après l'entraînement
router.post('/restart-pipeline', authMiddleware, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    if (trainingRunner.isRunning()) {
      res.status(409).json({ error: 'A training run is in progress — stop it before restarting the pipeline' });
      return;
    }
    await bringEngineBack();
    res.json({ status: 'Pipeline relancé', pipeline: pipelineManager.getStatus() });
  } catch (error) {
    console.error('[Training] Restart pipeline error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to restart pipeline') });
  }
});

// POST /api/training/export — Export trained LoRA weights
router.post('/export', authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { exportPath, loraOutputDir } = req.body;
    if (refuseIfNotText(res, { exportPath, loraOutputDir })) return;

    // A copy of files: it works while the engine is stopped for training (it used to go through the engine).
    const result = await exportLora({
      baseDir: engineFolder(),
      exportPath: exportPath ?? '', // blank: named after the dataset
      loraOutputDir: loraOutputDir ?? './lora_output',
    });

    res.json({
      status: (result.earlier ? 'WARNING: the last training made no final LoRA, this one is of an earlier training. ' : '')
        + `LoRA exported to ${result.destination}`
        + (!result.inMenuFolder
          ? '. It is NOT in the LoRA menu, which lists ACE-Step-1.5/lora_output only: export again with a plain name (no slash) to list it.'
          : result.listed ? '. It is now in the LoRA menu with its trigger word and training details.' : '. It is in the LoRA menu.'),
    });
  } catch (error) {
    if (error instanceof LoraExportError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('[Training] Export LoRA error:', error);
    res.status(engineErrorStatus(error)).json({ error: trainingErrorMessage(error, 'Failed to export LoRA') });
  }
});

export default router;
