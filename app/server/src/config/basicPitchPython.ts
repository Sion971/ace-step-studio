import path from 'path';

/**
 * Python used for the audio -> MIDI conversion (basic-pitch).
 *
 * basic-pitch now lives in the Demucs environment (Python 3.12, no TensorFlow). The old
 * basic-pitch-venv (Python 3.11 + TensorFlow) is still used while it exists, so that an
 * update by `git pull` alone keeps the conversion working; install.sh deletes it once
 * the new environment works. BASIC_PITCH_PYTHON_PATH always wins.
 */
export function basicPitchPython(
  serverDir: string,
  env: string | undefined,
  exists: (p: string) => boolean,
): string {
  if (env) return env;
  const oldVenv = path.join(serverDir, 'basic-pitch-venv', 'bin', 'python3');
  if (exists(oldVenv)) return oldVenv;
  return path.join(serverDir, 'demucs-venv', 'bin', 'python3');
}
