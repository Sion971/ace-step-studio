// utils/canExpandDescription.ts
import { isTrackTask } from '../components/audioModes';

/**
 * True when the language model writes the song from its description before it is made: the lyrics are empty. Not for a track task, nor for
 * an instrumental whose style is written: nothing is left to write, and a description left from another song gave it its tempo and key.
 */
export function canExpandDescription(f: { description: string; style: string; lyrics: string; instrumental: boolean; taskType: string }): boolean {
  return Boolean(f.description.trim()) && !f.lyrics.trim() && !isTrackTask(f.taskType) && !(f.instrumental && f.style.trim());
}
