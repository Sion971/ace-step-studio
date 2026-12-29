// services/leftovers.ts
//
// What a crash, or a computer switched off, leaves on the disk: half a LoRA being downloaded or exported, half a file being sent, up to
// several GB. Nothing else takes them away: each belongs to a job that ended with the server.
import { existsSync } from 'fs';
import { readdir, rm, stat } from 'fs/promises';
import path from 'path';
import { WORDS_SUFFIX } from './words-file.js';

export interface LeftoverPlaces { loraDir: string; uploadsDir: string; projectsDir: string; audioDir: string }

/** Only what was last written before `before` (the start of this server): what is there since belongs to somebody. */
export async function removeLeftovers(
  { loraDir, uploadsDir, projectsDir, audioDir }: LeftoverPlaces, before = Date.now() - process.uptime() * 1000,
): Promise<void> {
  const sweep = async (dir: string, deep: boolean, isLeftover: (name: string, dir: string) => boolean): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (isLeftover(entry.name, dir)) {
        try {
          if ((await stat(full)).mtimeMs >= before) continue;
          await rm(full, { recursive: true, force: true });
          console.log(`[Cleanup] left by a stop halfway, removed: ${full}`);
        } catch { /* in use, or gone: next time */ }
      } else if (deep && entry.isDirectory()) await sweep(full, deep, isLeftover);
    }
  };
  const isUpload = (name: string) => /^\.upload-.*\.tmp$/.test(name);
  await sweep(loraDir, false, (name) => name.startsWith('.hub-tmp-') || name.startsWith('.export-'));
  await sweep(uploadsDir, true, isUpload);
  await sweep(projectsDir, true, isUpload);
  await sweep(audioDir, true, (name, dir) => name.endsWith(WORDS_SUFFIX) && !existsSync(path.join(dir, name.slice(0, -WORDS_SUFFIX.length))));
}
