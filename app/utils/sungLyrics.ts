// Same rule as the server (server/src/services/sung-lyrics.ts).
// Lyrics with something to sing: words left once the [section] / [instrument] tags are removed. The lyric timing pass
// (LRC) and the lyric score need them; an instrumental, or lyrics like "[Intro]\n[Guitar riff]\n[Instrumental]", have none.
export const hasSungLyrics = (lyrics: string | undefined | null): boolean =>
  /\p{L}/u.test((lyrics ?? '').replace(/\[[^\]\n]*\]/g, ''));
