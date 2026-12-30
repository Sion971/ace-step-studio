// services/engine-folder.ts
import path from 'path';
import { fileURLToPath } from 'url';

/** ACE-Step-1.5: the one of ACESTEP_PATH (run.sh and run.bat always give it), or the one beside app/. */
export function engineFolder(): string {
  if (process.env.ACESTEP_PATH) return path.resolve(process.env.ACESTEP_PATH);
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../ACE-Step-1.5');
}
