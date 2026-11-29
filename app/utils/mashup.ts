// Mashup mode: how song B is brought onto song A (the server mixes; services/mashup.ts). A sets the tempo and the key.

export const MASHUP_STEMS = ['drums', 'bass', 'other', 'vocals'] as const;
export type MashupStem = (typeof MASHUP_STEMS)[number];

const NOTE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** The key's tonic as its relative major, 0 (C) to 11; null when the key is unknown or Auto. */
function majorTonic(key: string | undefined | null): number | null {
  const m = /^\s*([A-Ga-g])\s*([#♯b♭]?)\s*(major|minor|maj|min|m)?\s*$/i.exec((key ?? '').replace(/\s+/g, ' '));
  if (!m) return null;
  let n = NOTE[m[1].toUpperCase()];
  if (m[2] === '#' || m[2] === '♯') n += 1;
  if (m[2] === 'b' || m[2] === '♭') n -= 1;
  const minor = /^(minor|min|m)$/i.test(m[3] ?? '') && m[3] !== 'M';
  return (((n + (minor ? 3 : 0)) % 12) + 12) % 12; // a minor key shares its notes with the major three semitones up
}

/**
 * Semitones that bring B's key onto A's (the smallest move, -6 to +5), comparing relative majors: B in C major over A
 * in A minor moves by 0. Null when either key is unknown.
 */
export function keyShiftSemitones(bKey: string | undefined | null, aKey: string | undefined | null): number | null {
  const from = majorTonic(bKey);
  const to = majorTonic(aKey);
  if (from === null || to === null) return null;
  let d = (((to - from) % 12) + 12) % 12;
  if (d > 5) d -= 12;
  return d;
}

/**
 * How much faster B is played to follow A's tempo (A bpm / B bpm). When B is near half or double A's tempo, it follows
 * at half or double time rather than being stretched twice as much. Null when a tempo is unknown or out of reach.
 */
export function tempoRatio(aBpm: number | undefined | null, bBpm: number | undefined | null): number | null {
  const a = Number(aBpm);
  const b = Number(bBpm);
  if (!(a > 0) || !(b > 0)) return null;
  const candidates = [a / b, a / (2 * b), (2 * a) / b].filter((r) => r >= 0.5 && r <= 2);
  if (!candidates.length) return null;
  return candidates.reduce((best, r) => (Math.abs(Math.log(r)) < Math.abs(Math.log(best)) ? r : best));
}
