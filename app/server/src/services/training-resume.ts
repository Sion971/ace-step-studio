// services/training-resume.ts
//
// Where an unfinished training can go on from, kept next to the database: the Studio closed after a pause, a training that failed
// or a power cut left nothing to tell the next one, which then began an empty adapter.
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';
import { isCheckpointOf } from './lora-export.js';

type AdapterType = 'lora' | 'lokr';

const resumeFile = () => path.join(path.dirname(config.database.path), 'training-resume.json');

/** Notes the checkpoint to go on from; null: there is nothing left to resume. A training never ends because of it. */
export function keepResumePoint(checkpoint: string | null, adapterType: AdapterType): void {
  const file = resumeFile();
  try {
    if (!checkpoint) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(path.dirname(file), { recursive: true });
    // Written for good, then put in place: a power cut leaves the old note or the new one.
    const fd = openSync(`${file}.tmp`, 'w');
    try {
      writeSync(fd, JSON.stringify({ checkpoint, adapterType }));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(`${file}.tmp`, file);
  } catch (error) {
    console.warn('[Training] Could not note where to resume from:', error);
  }
}

/** The checkpoint noted, as the "Resume from" field takes it; null when there is none, or when it is no longer on the disk. */
export function readResumePoint(aceStepDir: string): string | null {
  try {
    const kept = JSON.parse(readFileSync(resumeFile(), 'utf8'));
    if (typeof kept?.checkpoint !== 'string') return null;
    return isCheckpointOf(path.resolve(aceStepDir, kept.checkpoint), kept.adapterType === 'lokr' ? 'lokr' : 'lora') ? kept.checkpoint : null;
  } catch {
    return null;
  }
}
