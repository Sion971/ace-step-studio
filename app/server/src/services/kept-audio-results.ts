// services/kept-audio-results.ts: the Studio's one store of stems and MIDI files (kept-results.ts says how it works).
import { config } from '../config/index.js';
import { KeptResults } from './kept-results.js';

export const keptResults = new KeptResults(config.demucsStaging.dir, () => config.demucsStaging.maxBytes);

keptResults.tidy();
setInterval(() => keptResults.tidy(), 10 * 60_000).unref();
