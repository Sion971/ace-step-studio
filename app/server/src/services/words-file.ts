/** The words heard in a song (services/video-words.ts) are kept next to it: "<audio>.words.json". */
export const WORDS_SUFFIX = '.words.json';
export const wordsCacheFile = (audioFile: string): string => `${audioFile}${WORDS_SUFFIX}`;
