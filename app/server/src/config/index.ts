import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_DIT_MODEL } from '../../../shared/models.js';
import { loadJwtSecret } from './jwt-secret.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  // 'development' is the mode the installed Studio runs in, on purpose: run.sh and run.bat leave NODE_ENV unset. The CORS
  // of index.ts accepts localhost, 127.0.0.1 and LAN addresses only in this mode; in 'production' the only origin
  // accepted is FRONTEND_URL (Vite's port 5173 by default), so every request of the interface served on port 3001, and
  // of a LAN device, would be refused ("Not allowed by CORS"). The server already listens on this machine only (or the
  // LAN behind its code), which is what keeps it closed, not this mode.
  nodeEnv: process.env.NODE_ENV || 'development',

  // Pipeline process management
  pipeline: {
    pythonPath: process.env.PYTHON_PATH || path.join(__dirname, '../../../../python/python.exe'),
    aceStepDir: process.env.ACESTEP_PATH || path.join(__dirname, '../../../../ACE-Step-1.5'),
    defaultModel: process.env.DEFAULT_MODEL || DEFAULT_DIT_MODEL,
    port: parseInt(process.env.ACESTEP_PORT || '8001', 10),
    healthCheckInterval: 10_000,  // 10 seconds
    startupTimeout: 300_000,     // 5 minutes (model loading is slow)
    // 10 par defaut ; run.bat le releve pour Windows (Smart App Control, voir TROUBLESHOOTING.md section 46).
    maxRestarts: Number.parseInt(process.env.PIPELINE_MAX_RESTARTS || '', 10) || 10,
    backoffBase: 500,            // ms, doubles each restart
    backoffMax: 15_000,          // 15 seconds max
  },

  // Conversion audio -> MIDI (basic-pitch, Spotify), dans l'environnement du moteur
  // (pipeline.pythonPath), sans TensorFlow. Apres un simple git pull, les anciens
  // environnements sont essayes ensuite (voir basicPitchPython.ts et routes/midi.ts).
  // Un appel ponctuel par conversion, pas de processus persistant.
  basicPitch: {
    serverDir: path.join(__dirname, '../..'),
    scriptPath: path.join(__dirname, '../../scripts/basic_pitch_convert.py'),
    // Timeout genereux mais fini : ONNX sur CPU pour un stem de quelques
    // minutes devrait prendre quelques secondes, pas les dizaines de
    // minutes observees avec la tentative navigateur/TensorFlow.js —
    // si ca depasse ce delai, quelque chose ne va pas, mieux vaut echouer
    // proprement que bloquer indefiniment.
    timeoutMs: 120_000,
  },
  // Separation de stems (Demucs, Meta AI), avec le Python du moteur (pipeline.pythonPath :
  // carte NVIDIA si elle est libre, voir services/stem-card.ts). Celui-ci, l'ancien
  // environnement des outils audio, n'est essaye qu'apres un simple git pull. Remplace la
  // separation precedente, cote navigateur uniquement (demucs-web/, WASM) :
  // fonctionnelle mais plafonnee par la RAM du poste client, en particulier
  // pour le mode 6 stems. L'inference Python native cote serveur n'a pas
  // cette limite.
  demucs: {
    pythonPath: process.env.DEMUCS_PYTHON_PATH || path.join(__dirname, '../../demucs-venv/bin/python3'),
    scriptPath: path.join(__dirname, '../../scripts/demucs_separate.py'),
    // Confirme en pratique : ~53s sur CPU pour un morceau complet (modele
    // 6 stems, htdemucs_6s). Marge genereuse pour des morceaux plus longs
    // ou un premier appel incluant le telechargement du modele.
    timeoutMs: 600_000,
  },

  // Les stems et les MIDI deja faits, gardes pour resservir (services/kept-results.ts). Au-dela de cette taille, les moins
  // recemment utilises partent. Un morceau de 4 minutes pese environ 45 Mo par piste. STEMS_KEEP_GB=0 : rien n'est garde
  // plus d'une demi-heure sans servir.
  demucsStaging: {
    dir: process.env.DEMUCS_STAGING_DIR || path.join(__dirname, '../../temp/demucs-staging'),
    get maxBytes() {
      const gb = Number.parseFloat(process.env.STEMS_KEEP_GB ?? '');
      return (Number.isFinite(gb) && gb >= 0 ? gb : 2) * 1024 ** 3;
    },
  },

  // SQLite database
  database: {
    path: process.env.DATABASE_PATH || path.join(__dirname, '../../data/acestep.db'),
  },

  // ACE-Step API (local)
  acestep: {
    apiUrl: process.env.ACESTEP_API_URL || 'http://localhost:8001',
  },

  // Frontend URL
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',

  // Storage (local only)
  storage: {
    provider: 'local' as const,
    audioDir: process.env.AUDIO_DIR || path.join(__dirname, '../../public/audio'),
  },

  // Zone de depot temporaire pour "Ouvrir dans l'editeur" (stems separes
  // par Demucs, existant uniquement comme buffers en memoire cote
  // navigateur — jamais de fichier serveur reel). L'editeur AudioMass
  // s'ouvre comme une page SEPAREE : une URL blob: creee dans la page
  // React ne lui est pas accessible. On encode le stem en WAV cote
  // client, on le depose ici temporairement, et l'editeur le recupere
  // via une vraie URL HTTP de meme origine — voir routes/audio-editor.ts.
  audioEditorStaging: {
    dir: process.env.AUDIO_EDITOR_STAGING_DIR || path.join(__dirname, '../../temp/audio-editor-staging'),
    ttlMs: 5 * 60 * 1000, // purge automatique 5 min apres depot — l'editeur
    // recupere le fichier presque immediatement a l'ouverture, pas besoin
    // de le garder plus longtemps.
  },

  // Training datasets (inside ACE-Step-1.5 so Gradio can access them)
  datasets: {
    dir: process.env.DATASETS_DIR || path.join(__dirname, '../../../ACE-Step-1.5/datasets'),
    uploadsDir: process.env.DATASETS_UPLOADS_DIR || path.join(__dirname, '../../../ACE-Step-1.5/datasets/uploads'),
  },

  // Simplified JWT (for local session, not critical security)
  jwt: {
    // Random per install, kept next to the database (see jwt-secret.ts), unless JWT_SECRET holds the user's own value.
    secret: loadJwtSecret(
      process.env.JWT_SECRET,
      path.join(path.dirname(process.env.DATABASE_PATH || path.join(__dirname, '../../data/acestep.db')), 'jwt-secret'),
    ),
    expiresIn: '365d', // Long-lived for local app
  },
};
