import path from 'path';

/**
 * Pythons to try for the audio -> MIDI conversion (basic-pitch), in order.
 *
 * basic-pitch now lives in the engine's environment (install.sh / install.bat). Until the Studio is reinstalled
 * (an update by `git pull` alone), the engine has no basic-pitch: the old environments are tried next, while they
 * exist (basic-pitch-venv, then the audio tools demucs-venv). BASIC_PITCH_PYTHON_PATH comes right after the engine.
 */
export function basicPitchPythons(serverDir: string, engine: string, env: string | undefined, exists: (p: string) => boolean): string[] {
  const candidates = [
    engine,
    env || '',
    path.join(serverDir, 'basic-pitch-venv', 'bin', 'python3'),
    path.join(serverDir, 'demucs-venv', 'bin', 'python3'),
  ];
  const out: string[] = [];
  for (const p of candidates) {
    if (p && exists(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

export interface ConvertResult {
  success: boolean;
  code?: string;
  noteCount?: number;
  elapsedSeconds?: number;
  outputPath?: string;
  warning?: string;
  error?: string;
}

/** Runs the conversion with each Python in turn, moving on only when one cannot import basic-pitch ("no-basic-pitch")
 *  or ended without its JSON line ("no-output"). */
export async function convertWithFallback(pythons: string[], run: (python: string) => Promise<ConvertResult>): Promise<ConvertResult> {
  if (pythons.length === 0) {
    throw new Error('No Python environment with basic-pitch found: run install.sh (or install.bat) again.');
  }
  let result: ConvertResult = { success: false };
  for (const python of pythons) {
    result = await run(python);
    if (result.code !== 'no-basic-pitch' && result.code !== 'no-output') return result;
    console.log(`[basic-pitch] not usable with ${python} (${result.error ?? 'import failed'}): trying the next environment`);
  }
  return result;
}
