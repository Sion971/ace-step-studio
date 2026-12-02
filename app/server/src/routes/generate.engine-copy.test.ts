import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The status route needs the whole pipeline; this pins where the engine's temporary copy is deleted (removeEngineCopy is
// tested in services/local-audio.test.ts).
describe('generate status: the engine copy', () => {
  const src = readFileSync(resolve(__dirname, 'generate.ts'), 'utf8');
  const stored = src.indexOf('localPaths.push(storedPath);');
  const fallback = src.indexOf('} catch (downloadError) {', stored);

  it('is deleted once the song is stored under the user folder', () => {
    expect(stored).toBeGreaterThan(0);
    expect(src.slice(stored, fallback)).toContain('await removeEngineCopy(audioUrl, config.storage.audioDir);');
  });

  it('is kept when the song could not be stored and points to it (the fallback row uses audioUrl)', () => {
    const end = src.indexOf('aceStatus.result.audioUrls = localPaths;', fallback);
    expect(src.slice(fallback, end)).not.toContain('removeEngineCopy');
  });
});
