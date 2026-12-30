/** Where the library is: what "Export my library" takes and what a restore replaces. */
import path from 'path';
import { config } from '../config/index.js';
import type { BackupPaths } from './library-backup.js';

export const PROJECTS_DIR = process.env.STUDIO_PROJECTS_DIR || path.join(path.dirname(config.database.path), 'studio-projects');

/** Every LoRA of the menu, trained here or installed. */
export const LORA_DIR = path.join(config.pipeline.aceStepDir, 'lora_output');

export const libraryPaths = (): BackupPaths => ({
  dbPath: config.database.path,
  audioDir: config.storage.audioDir,
  projectsDir: PROJECTS_DIR,
  loraDir: LORA_DIR,
});
