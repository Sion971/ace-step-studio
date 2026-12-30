// services/audio-kinds.ts: the audio files the page may send. What a phone records and sends (Opus, in .ogg or .opus) is among them.
const TYPES = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/flac', 'audio/x-flac', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'video/mp4',
  'audio/ogg', 'application/ogg', 'audio/opus']);

export const isAudioKind = ({ mimetype, originalname }: { mimetype: string; originalname: string }): boolean =>
  TYPES.has(mimetype) || mimetype.startsWith('audio/webm') // the browser's recorder, "audio/webm;codecs=opus"
  || /\.(mp3|wav|flac|m4a|mp4|aac|ogg|opus|webm)$/i.test(originalname);

/** multer's refusal of another kind; receive-upload.ts gives the page its code. */
export const audioKindRefused = (): Error => Object.assign(new Error('This kind of file cannot be imported. Use MP3, WAV, FLAC, OGG, OPUS, M4A or MP4.'), { refused: 'audio_kind' });
