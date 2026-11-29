// services/demucs-runner.ts
//
// One Demucs separation in its own Python environment (config.demucs): spawn, wait, read the one JSON line the script
// writes, done. Taken out of routes/demucs.ts so the mashup (routes/referenceTrack.ts) can use it too.
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { config } from '../config/index.js';

export interface SeparateResult {
  success: boolean;
  model?: string;
  stems?: Record<string, string>;
  elapsedSeconds?: number;
  error?: string;
}

/** Lance le script Python dans le venv isole, avec timeout. Retourne le
 *  JSON qu'il ecrit sur stdout (voir demucs_separate.py — contrat
 *  strict, une seule ligne JSON, jamais du texte libre). */
export function runSeparation(inputPath: string, outputDir: string, stemMode: '4' | '6'): Promise<SeparateResult> {
  return new Promise((resolve, reject) => {
    if (!existsSync(config.demucs.pythonPath)) {
      reject(new Error(
        `Demucs environment not found: ${config.demucs.pythonPath}. ` +
        `Run setup-demucs-venv.sh from app/server/ before using this feature.`
      ));
      return;
    }

    const proc = spawn(config.demucs.pythonPath, [config.demucs.scriptPath, inputPath, outputDir, stemMode], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    proc.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    // stderr = progression/diagnostic (voir le script), on le relaie tel
    // quel dans les logs serveur sans bloquer sur son contenu.
    proc.stderr.on('data', (chunk) => { console.log(`[demucs] ${chunk.toString().trim()}`); });

    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Separation interrupted after ${config.demucs.timeoutMs / 1000}s (timeout).`));
    }, config.demucs.timeoutMs);

    proc.on('close', () => {
      clearTimeout(timeout);
      const line = stdout.trim().split('\n').pop() || '';
      try {
        resolve(JSON.parse(line) as SeparateResult);
      } catch {
        reject(new Error(`Unexpected output from the separation script: ${stdout.slice(0, 500)}`));
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}
