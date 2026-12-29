import { config } from '../../config/index.js';
import { writeFile, unlink, stat, mkdir, copyFile, readFile, rm } from 'fs/promises';
import path from 'path';
import { wordsCacheFile } from '../words-file.js';
import type { StorageProvider } from './index.js';

const AUDIO_DIR = config.storage.audioDir;

export class LocalStorageProvider implements StorageProvider {
  private audioDir: string;

  constructor() {
    this.audioDir = AUDIO_DIR;
  }

  async upload(key: string, data: Buffer, _contentType: string): Promise<string> {
    const filepath = path.join(this.audioDir, key);
    await mkdir(path.dirname(filepath), { recursive: true });
    await writeFile(filepath, data);
    return key;
  }

  async getUrl(key: string, _expiresIn?: number): Promise<string> {
    const cleanKey = key.startsWith('/audio/') ? key.slice('/audio/'.length) : key;
    return `/audio/${cleanKey.replace(/^\/+/, '')}`;
  }

  getPublicUrl(key: string): string {
    const cleanKey = key.startsWith('/audio/') ? key.slice('/audio/'.length) : key;
    return `/audio/${cleanKey.replace(/^\/+/, '')}`;
  }

  async delete(key: string): Promise<void> {
    const filepath = path.join(this.audioDir, key);
    await rm(wordsCacheFile(filepath), { force: true }).catch(() => undefined);
    try {
      await unlink(filepath);
    } catch (err) {
      const error = err as NodeJS.ErrnoException;
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }

  async exists(key: string): Promise<boolean> {
    const filepath = path.join(this.audioDir, key);
    try {
      await stat(filepath);
      return true;
    } catch {
      return false;
    }
  }

  async copy(sourceKey: string, destKey: string): Promise<void> {
    const sourcePath = path.join(this.audioDir, sourceKey);
    const destPath = path.join(this.audioDir, destKey);
    await mkdir(path.dirname(destPath), { recursive: true });
    await copyFile(sourcePath, destPath);
  }

  /** Used by the manual cover-regen endpoint to retag the embedded MP3
   *  ID3 cover frame in place. Local-only — S3 providers omit this so
   *  callers fall back to leaving the embedded thumbnail stale rather
   *  than paying a full audio download just to retag. */
  async read(key: string): Promise<Buffer> {
    const filepath = path.join(this.audioDir, key);
    return readFile(filepath);
  }
}
