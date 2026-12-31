/** The longest title kept: a longer one is cut. */
export const MAX_TITLE = 200;

/** A title given to a song, or the name of a playlist, trimmed and cut; null when there is none. */
export const cleanTitle = (title: unknown): string | null =>
  (typeof title === 'string' ? Array.from(title.trim()).slice(0, MAX_TITLE).join('').trim() : '') || null;
