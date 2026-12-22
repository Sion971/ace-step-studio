// The server's own estimate (used when the length is on auto without the language model), shown here before the song is made.
import { estimateDurationFromLyrics } from '../server/src/services/lyrics-duration';

// Measured with Whisper on 68 songs of a real library (22 Dec 2026): under 95 % of the estimate the end of the lyrics was
// missing or cut in 13 songs of 29; from there up, in 3 of 39.
const ENOUGH = 0.95;
// The estimate never goes under this: a short text is not "60 s needed", so nothing is said about it.
const SHORTEST_ESTIMATE = 60;

/** The length in seconds the lyrics need when `duration` is too short for them, or null when there is nothing to say. */
export function roomForLyrics(lyrics: string, duration: number, bpm: number, maxSeconds: number): number | null {
  if (!(duration > 0)) return null;
  const needed = estimateDurationFromLyrics(lyrics, { bpm, maxSeconds });
  return needed !== null && needed > SHORTEST_ESTIMATE && duration < needed * ENOUGH ? needed : null;
}
