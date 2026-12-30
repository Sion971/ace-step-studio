// First: before anything opens the database.
import './services/restore-at-start.js';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';

// Load .env from project root (parent of server directory)
const __filename_init = fileURLToPath(import.meta.url);
const __dirname_init = path.dirname(__filename_init);
dotenv.config({ path: path.join(__dirname_init, '../../.env') });
import cron from 'node-cron';
import { config } from './config/index.js';
import { cleanupDeletedSongs } from './services/cleanup.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import { existsSync } from 'fs';
import authRoutes from './routes/auth.js';
import songsRoutes from './routes/songs.js';
import generateRoutes from './routes/generate.js';
import machineRoutes from './routes/machine.js';
import modelsRoutes from './routes/models.js';
import writingRoutes from './routes/writing.js';
import usersRoutes from './routes/users.js';
import playlistsRoutes from './routes/playlists.js';
import referenceTrackRoutes from './routes/referenceTrack.js';
import loraRoutes from './routes/lora.js';
import loraHubRoutes from './routes/lora-hub.js';
import { createPresenceRouter } from './routes/presence.js';
import { libraryId } from './services/library-restore.js';
import { libraryPaths } from './services/library-paths.js';
import { Presence } from './services/presence.js';
import { studioIsBusy } from './services/studio-busy.js';
import { removeLeftovers } from './services/leftovers.js';
import { requestErrors } from './middleware/request-errors.js';
import { removeOldTrash } from './services/song-trash.js';
import trashRoutes from './routes/trash.js';
import { LORA_DIR, PROJECTS_DIR } from './services/library-paths.js';
import { aiCover } from './services/ai-cover.js';
import { work } from './services/work.js';
import { recoverLeftSongs } from './services/finished-songs.js';
import trainingRoutes from './routes/training.js';
import settingsRoutes from './routes/settings.js';
import { createBackupRouter } from './routes/backup.js';
import pipelineRoutes from './routes/pipeline.js';
import renderVideoRoutes from './routes/render-video.js';
import toolsRoutes from './routes/tools.js';
import benchmarkRoutes from './routes/benchmark.js';
import midiRoutes from './routes/midi.js';
import demucsRoutes from './routes/demucs.js';
import loudnormRoutes from './routes/loudnorm.js';
import audioAnalysisRoutes from './routes/audio-analysis.js';
import sungWordsRoutes from './routes/sung-words.js';
import studioProjectsRoutes from './routes/studio-projects.js';
import savedStylesRoutes from './routes/saved-styles.js';
import { pipelineManager } from './services/pipeline-manager.js';
import { maybeOpenBrowser } from './services/open-browser.js';
import { windowsBlockHint } from './services/windows-block-hint.js';
import { isLanMode, listenHost, localHostGuard } from './services/local-only.js';
import { resolveLanPin, lanPinGate } from './services/lan-pin.js';
import { MAIN_PAGE_CSP } from './services/main-csp.js';
import { pool } from './db/pool.js';
import { SONG_COLUMNS } from './db/song-columns.js';
import './db/migrate.js';
import { pageFallback } from './middleware/page-fallback.js';

// Don't crash on unhandled rejections from third-party clients (e.g. @gradio/client
// throws after stream close on missing endpoints). Log + continue serving requests.
process.on('unhandledRejection', (reason: unknown) => {
  const msg = (reason instanceof Error) ? reason.message : String(reason);
  console.error('[unhandledRejection]', msg);
});
// Kept running on purpose (same reason), but with the whole stack: a message alone does not say where it came from.
process.on('uncaughtException', (err: Error) => {
  console.error('[uncaughtException]', err?.stack || err?.message || String(err));
});

const app = express();
const lanMode = isLanMode();

// This machine only, unless STUDIO_LAN=1 (see services/local-only.ts).
app.use(localHostGuard(lanMode));

// Security headers
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    directives: MAIN_PAGE_CSP,
  },
}));

// In LAN mode, a device must give the code once (see services/lan-pin.ts). This machine skips it only when it opens the Studio
// by a local name (localhost, 127.0.0.1): under any other name it may be a web page that rebound its domain, and gives the code too.
const lanPin = lanMode ? resolveLanPin() : null;
app.use(lanPinGate({ enabled: lanMode, pin: lanPin?.pin ?? '', secret: config.jwt.secret }));

// Middleware
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);
    // Allow localhost and 127.0.0.1 on any port in development
    if (config.nodeEnv === 'development') {
      if (origin.includes('localhost') || origin.includes('127.0.0.1')) {
        return callback(null, true);
      }
      // Allow LAN IPs (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
      const lanPattern = /^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/;
      if (lanPattern.test(origin)) {
        return callback(null, true);
      }
    }
    // Allow configured frontend URL
    if (origin === config.frontendUrl) {
      return callback(null, true);
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));

app.use(express.json({ limit: '50mb' }));

// Serve static audio files
app.use('/audio', express.static(config.storage.audioDir, {
  // Express does not know .opus, and helmet's "nosniff" keeps a browser from finding out.
  setHeaders: (res, file) => { if (/\.opus$/i.test(file)) res.setHeader('Content-Type', 'audio/ogg'); },
}));

// Audio Editor (AudioMass) - needs relaxed CSP for inline scripts and external images
app.use('/editor', (_req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' blob: data: http://localhost:* https:; connect-src 'self' http://localhost:* https:; worker-src 'self' blob:");
  next();
}, express.static(path.join(__dirname, '../audio-editor')));

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'ACE-Step UI API' });
});

// Search endpoint
app.get('/api/search', async (req, res) => {
  const query = (req.query.q as string)?.trim();
  const type = req.query.type as string;

  if (!query) {
    res.status(400).json({ error: 'Search query required' });
    return;
  }

  try {
    const searchPattern = `%${query}%`;
    const results: { songs: unknown[]; creators: unknown[]; playlists: unknown[] } = {
      songs: [],
      creators: [],
      playlists: [],
    };

    if (!type || type === 'all' || type === 'songs') {
      const songsResult = await pool.query(
        `SELECT ${SONG_COLUMNS},
                u.username as creator, u.avatar_url as creator_avatar
         FROM library_songs s
         LEFT JOIN users u ON s.user_id = u.id
         WHERE s.is_public = 1
           AND (s.title LIKE ? COLLATE NOCASE OR s.style LIKE ? COLLATE NOCASE)
         ORDER BY s.like_count DESC
         LIMIT 20`,
        [searchPattern, searchPattern]
      );
      results.songs = songsResult.rows;
    }

    if (!type || type === 'all' || type === 'creators') {
      const creatorsResult = await pool.query(
        `SELECT u.id, u.username, u.bio, u.avatar_url, u.created_at
         FROM users u
         WHERE u.username LIKE ? COLLATE NOCASE
         ORDER BY u.username COLLATE NOCASE
         LIMIT 20`,
        [searchPattern]
      );
      results.creators = creatorsResult.rows;
    }

    if (!type || type === 'all' || type === 'playlists') {
      const playlistsResult = await pool.query(
        `SELECT p.id, p.name, p.description, p.cover_url, p.created_at,
                u.username as creator, u.avatar_url as creator_avatar,
                (SELECT COUNT(*) FROM library_playlist_songs ps WHERE ps.playlist_id = p.id) as song_count
         FROM playlists p
         JOIN users u ON p.user_id = u.id
         WHERE p.is_public = 1 AND p.name LIKE ? COLLATE NOCASE
         ORDER BY (SELECT COUNT(*) FROM library_playlist_songs ps WHERE ps.playlist_id = p.id) DESC
         LIMIT 20`,
        [searchPattern]
      );
      results.playlists = playlistsResult.rows;
    }

    res.json(results);
  } catch (error) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Search failed' });
  }
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/songs', songsRoutes);
app.use('/api/generate', generateRoutes, modelsRoutes, writingRoutes, machineRoutes);
app.use('/api/trash', trashRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/playlists', playlistsRoutes);
app.use('/api/reference-tracks', referenceTrackRoutes);
app.use('/api/lora', loraRoutes);
app.use('/api/lora-hub', loraHubRoutes);
app.use('/api/training', trainingRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/pipeline', pipelineRoutes);

// Stop-on-close (run.sh --quit-on-close): every open page holds one connection here; when the last one goes the Studio stops.
// `shutdownStudio` is set by startServer() below. Without the flag, pages are counted but nothing is ever stopped.
let shutdownStudio: () => Promise<void> = async () => {};
const presence = new Presence({
  enabled: process.env.STUDIO_QUIT_ON_CLOSE === 'true',
  graceMs: Number(process.env.STUDIO_QUIT_GRACE_MS) > 0 ? Number(process.env.STUDIO_QUIT_GRACE_MS) : undefined,
  isBusy: studioIsBusy,
  onQuit: () => void shutdownStudio(),
});
app.use('/api/presence', createPresenceRouter(presence, undefined, libraryId(libraryPaths())));
// A library export in progress keeps the Studio running, like an open page.
app.use('/api/backup', createBackupRouter({ hold: () => presence.connect() }));
// One still picture (a JPEG data URL of a few MB) and the lyrics.
app.use('/api/render-video', express.json({ limit: '50mb' }), renderVideoRoutes);
app.use('/api/tools', toolsRoutes);
app.use('/api/benchmark', benchmarkRoutes);
app.use('/api/midi', midiRoutes);
app.use('/api/demucs', demucsRoutes);
app.use('/api/loudnorm', loudnormRoutes);
app.use('/api/audio-analysis', audioAnalysisRoutes);
app.use('/api/sung-words', sungWordsRoutes);
app.use('/api/studio-projects', studioProjectsRoutes);
app.use('/api/saved-styles', savedStylesRoutes);

// GET /api/changelog — serve CHANGELOG.md as plain text
app.get('/api/changelog', (_req, res) => {
  const changelogPath = path.resolve(__dirname, '../../../CHANGELOG.md');
  if (existsSync(changelogPath)) {
    res.type('text/plain').sendFile(changelogPath);
  } else {
    res.status(404).json({ error: 'CHANGELOG.md not found' });
  }
});

// Error handler (must be before static serving catch-all)
app.use(requestErrors);

// In production, serve Vite build output
const distPath = path.join(__dirname, '../../dist');
if (existsSync(distPath)) {
  console.log(`[Server] Serving frontend from ${distPath}`);
  app.use('/assets', express.static(path.join(distPath, 'assets'), {
    maxAge: '1y',
    immutable: true,
  }));
  app.use(express.static(distPath));
  app.get('*', pageFallback(path.resolve(distPath, 'index.html')));
} else {
  console.log('[Server] No dist/ found — frontend served by Vite dev server');
}

// Schedule cleanup job to run daily at 3 AM
cron.schedule('0 3 * * *', async () => {
  try {
    await cleanupDeletedSongs();
    await removeOldTrash();
  } catch (error) {
    console.error('Cleanup job failed:', error);
  }
});

// Start pipeline if managed mode
const managePipeline = process.env.MANAGE_PIPELINE === 'true';

async function startServer() {
  // Before the page can ask about them: the songs an earlier run finished without keeping them.
  await recoverLeftSongs().catch((error) => console.error('[Generate] the songs of the last run could not be checked:', error));

  void removeOldTrash().catch((error) => console.error('[Trash] could not be checked:', error));

  if (managePipeline) {
    console.log('[Server] Starting pipeline manager...');
    pipelineManager.start().catch(err => {
      console.error('[Server] Pipeline start error:', err.message);
      const hint = windowsBlockHint(err, path.resolve(config.pipeline.aceStepDir, '..'));
      if (hint) console.error(hint);
    });
  }

  function tryListen(port: number) {
    const server = app.listen(port, listenHost(lanMode), () => {
      config.port = port;
      console.log(`ACE-Step UI Server running on http://localhost:${port}`);
      console.log(`Environment: ${config.nodeEnv}`);
      if (managePipeline) {
        console.log(`Pipeline: managed (port ${config.pipeline.port})`);
      } else {
        console.log(`ACE-Step API: ${config.acestep.apiUrl} (external)`);
      }

      void removeLeftovers({
        loraDir: LORA_DIR, uploadsDir: config.datasets.uploadsDir, projectsDir: PROJECTS_DIR, audioDir: config.storage.audioDir,
        checkpointsDir: process.env.ACESTEP_CHECKPOINTS_DIR || path.join(config.pipeline.aceStepDir, 'checkpoints'),
      });

      // Open the browser right away: the first-launch screen shows the model downloads while the engine starts.
      maybeOpenBrowser({ managed: managePipeline, port });

      if (!lanMode) return;
      void import('os').then(os => {
        const nets = os.networkInterfaces();
        for (const name of Object.keys(nets)) {
          for (const net of nets[name] || []) {
            if (net.family === 'IPv4' && !net.internal) {
              console.log(`LAN access: http://${net.address}:${port}`);
            }
          }
        }
        console.log(`[LAN] Code for the other devices: ${lanPin?.pin}${lanPin?.generated ? ' (new at each start; set STUDIO_PIN to keep your own)' : ' (STUDIO_PIN)'}`);
        if (lanPin?.tooShort) console.warn('[LAN] STUDIO_PIN is shorter than 6 characters: not used, a code was made for this run instead.');
      });
    });

    // Node ends any request not received within 5 minutes: a backup of tens of GB being restored can take longer.
    server.requestTimeout = 0;

    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && port < config.port + 10) {
        console.log(`[Server] Port ${port} busy, trying ${port + 1}...`);
        tryListen(port + 1);
      } else {
        console.error(`[Server] Failed to start:`, err.message);
        process.exit(1);
      }
    });
  }

  tryListen(config.port);

  // Graceful shutdown
  const shutdown = async () => {
    console.log('\nShutting down...');
    work.stopAll();
    aiCover.shutdown();
    if (managePipeline) {
      await pipelineManager.shutdown();
    }
    process.exit(0);
  };
  shutdownStudio = shutdown;

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // Closing the terminal: the engine leads its own session outside Windows (engineSpawnOptions) and no longer gets the
  // hangup itself, so the server stops it. Without this handler Node would exit at once and leave the engine running.
  process.on('SIGHUP', shutdown);
  process.on('exit', () => {
    if (managePipeline && pipelineManager.getStatus().state !== 'stopped') {
      void pipelineManager.shutdown();
    }
  });
}

void startServer();
