// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

// A song in the bin keeps its row: what lists or counts songs reads library_songs and library_playlist_songs (migrate.ts), which leave
// it out; library_reference_tracks and library_playlist_tracks for the imported audio. These may read the tables: they keep, repair or remove the songs, or look for the words of an audio file.
const MAY = ['db/migrate.ts', 'routes/audio-analysis.ts', 'services/cleanup.ts', 'services/finished-songs.ts', 'services/library-restore.ts',
  'services/song-trash.ts', 'services/track-analysis.ts', 'services/video-words.ts', 'services/workspace-file.ts'];

it('what shows songs leaves out those in the bin', () => {
  const root = path.resolve(__dirname, '..');
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '.'], { cwd: root, encoding: 'utf8' }).split('\n')
    .filter((f) => f.endsWith('.ts') && !f.includes('.test.') && !MAY.includes(f));
  const direct = files.flatMap((f) => readFileSync(path.join(root, f), 'utf8').split('\n')
    .filter((line) => /\b(FROM|JOIN) (songs|playlist_songs|reference_tracks|playlist_tracks)\b/.test(line) && !/DELETE FROM|MAX\(position\)|^\s*(\/\/|\*)/.test(line)).map((line) => `${f}: ${line.trim()}`));
  expect(direct).toEqual([]);
});
