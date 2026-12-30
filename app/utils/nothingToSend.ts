// Whether Create is greyed. Apart from the components, so that a test compares it with the answers of the server's route
// (server/src/routes/generate.same-rule.test.ts).
import { hasSongInput } from '../shared/generation-params.js';

/**
 * True when Create must stay greyed. Custom view: the engine would get nothing
 * to work from (it answers 400): no description, style, lyrics or audio.
 * Simple view: the description IS the input, so an empty one blocks even if
 * hidden fields (style, lyrics, audio) are filled: a generation must never
 * start from things the user cannot see.
 */
export function hasNothingToSend(f: { description: string; style: string; lyrics: string; referenceAudioUrl: string; sourceAudioUrl: string }, view: 'simple' | 'custom' = 'custom'): boolean {
  if (view === 'simple') return !f.description.trim();
  return !f.description.trim() && !hasSongInput(f);
}
