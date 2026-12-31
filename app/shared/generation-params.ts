// What a generation is asked with: the fields the page sends, the server keeps with the song and the engine client reads.
//
// The list used to be written by hand in six places (two types on the page, the request it builds, the route's type, its reading of
// the body and the parameters it keeps). A field forgotten in one of them was dropped without a word. To add a setting: one line in
// the type and one in GENERATION_FIELDS (the compiler asks for it), then what the engine does with it, in buildGenerationRequest of
// server/src/services/acestep.ts.
//
// Read by the page and by the server: nothing is imported here, neither React nor Node.

export interface GenerationParams {
  /** The workspace open when the song was asked for: the server files the finished songs in it. */
  workspaceId?: string;

  /** False: the engine writes the song from `songDescription`. */
  customMode: boolean;
  songDescription?: string;
  prompt?: string;
  lyrics: string;
  style: string;
  title: string;
  instrumental: boolean;
  vocalLanguage?: string;
  /** Not for the engine (the gender is in the style): kept with the song so Reuse sets the selector back. */
  vocalGender?: 'male' | 'female';

  // Left out: the engine, or the language model, picks.
  duration?: number;
  bpm?: number;
  keyScale?: string;
  timeSignature?: string;

  ditModel?: string;
  loraLoaded?: boolean;
  inferenceSteps?: number;
  guidanceScale?: number;
  batchSize?: number;
  randomSeed?: boolean;
  seed?: number;
  thinking?: boolean;
  enhance?: boolean;
  inferMethod?: 'ode' | 'sde';
  shift?: number;
  useAdg?: boolean;
  cfgIntervalStart?: number;
  cfgIntervalEnd?: number;
  customTimesteps?: string;
  samplerMode?: string;
  schedulerType?: string;
  velocityNormThreshold?: number;
  velocityEmaFactor?: number;
  latentShift?: number;
  latentRescale?: number;

  // Language model
  lmTemperature?: number;
  lmCfgScale?: number;
  lmTopK?: number;
  lmTopP?: number;
  lmNegativePrompt?: string;
  lmBackend?: 'pt' | 'vllm';
  lmModel?: string;
  useCotMetas?: boolean;
  useCotCaption?: boolean;
  useCotLanguage?: boolean;
  isFormatCaption?: boolean;
  constrainedDecodingDebug?: boolean;
  allowLmBatch?: boolean;
  lmBatchChunkSize?: number;
  /** OpenRouter model that wrote the words or the style: kept on the song. */
  openrouterModel?: string | null;

  // Source and reference audio, and the task
  taskType?: string;
  referenceAudioUrl?: string;
  sourceAudioUrl?: string;
  referenceAudioTitle?: string;
  sourceAudioTitle?: string;
  audioCodes?: string;
  instruction?: string;
  audioCoverStrength?: number;
  coverNoiseStrength?: number;
  repaintingStart?: number;
  repaintingEnd?: number;
  repaintMode?: 'conservative' | 'balanced' | 'aggressive' | 'most_natural';
  repaintStrength?: number;
  trackName?: string;
  completeTrackClasses?: string[];
  /** Lego / Complete: also make a mix (source audio + new track). */
  mixWithSource?: boolean;
  /** Level of the new track in the mix, in % (80 by default). */
  mixStemLevel?: number;

  // DCW (Differential Correction in Wavelet domain)
  dcwEnabled?: boolean;
  dcwMode?: 'low' | 'high' | 'double' | 'pix';
  dcwScaler?: number;
  dcwHighScaler?: number;
  dcwWavelet?: string;

  // Retake: a variance-preserving blend with an independent noise draw
  retakeSeed?: number;
  retakeVariance?: number;

  // Flow-edit: the source morphed toward the style and words asked
  flowEditMorph?: boolean;
  flowEditSourceCaption?: string;
  flowEditSourceLyrics?: string;
  flowEditNMin?: number;
  flowEditNMax?: number;
  flowEditNAvg?: number;

  // What comes out
  audioFormat?: 'mp3' | 'flac' | 'wav' | 'opus' | 'aac';
  mp3Bitrate?: string;
  mp3SampleRate?: number;
  enableNormalization?: boolean;
  normalizationDb?: number;
  fadeInDuration?: number;
  fadeOutDuration?: number;
  autogen?: boolean;
  getScores?: boolean;
  scoreScale?: number;
  getLrc?: boolean;
  /** `ai`: the server makes a cover from `prompt` once the audio is done (GPU only). */
  cover?: { ai: boolean; seedMode?: 'song' | 'random'; prompt?: string };
}

/** Every field of the type: the compiler refuses one that is missing here, or that is not in the type. */
export const GENERATION_FIELDS: Record<keyof GenerationParams, true> = {
  workspaceId: true, customMode: true, songDescription: true, prompt: true, lyrics: true, style: true, title: true, instrumental: true,
  vocalLanguage: true, vocalGender: true, duration: true, bpm: true, keyScale: true, timeSignature: true, ditModel: true, loraLoaded: true,
  inferenceSteps: true, guidanceScale: true, batchSize: true, randomSeed: true, seed: true, thinking: true, enhance: true, inferMethod: true,
  shift: true, useAdg: true, cfgIntervalStart: true, cfgIntervalEnd: true, customTimesteps: true, samplerMode: true, schedulerType: true,
  velocityNormThreshold: true, velocityEmaFactor: true, latentShift: true, latentRescale: true, lmTemperature: true, lmCfgScale: true, lmTopK: true,
  lmTopP: true, lmNegativePrompt: true, lmBackend: true, lmModel: true, useCotMetas: true, useCotCaption: true, useCotLanguage: true,
  isFormatCaption: true, constrainedDecodingDebug: true, allowLmBatch: true, lmBatchChunkSize: true, openrouterModel: true, taskType: true,
  referenceAudioUrl: true, sourceAudioUrl: true, referenceAudioTitle: true, sourceAudioTitle: true, audioCodes: true, instruction: true,
  audioCoverStrength: true, coverNoiseStrength: true, repaintingStart: true, repaintingEnd: true, repaintMode: true, repaintStrength: true,
  trackName: true, completeTrackClasses: true, mixWithSource: true, mixStemLevel: true, dcwEnabled: true, dcwMode: true, dcwScaler: true,
  dcwHighScaler: true, dcwWavelet: true, retakeSeed: true, retakeVariance: true, flowEditMorph: true, flowEditSourceCaption: true,
  flowEditSourceLyrics: true, flowEditNMin: true, flowEditNMax: true, flowEditNAvg: true, audioFormat: true, mp3Bitrate: true, mp3SampleRate: true,
  enableNormalization: true, normalizationDb: true, fadeInDuration: true, fadeOutDuration: true, autogen: true, getScores: true, scoreScale: true,
  getLrc: true, cover: true,
};

/** The known fields of `source` that have a value, and nothing else. */
export function generationFields<T extends object>(source: T): Partial<Pick<T, Extract<keyof T, keyof GenerationParams>>> {
  const given = source as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(GENERATION_FIELDS).filter((key) => given[key] !== undefined).map((key) => [key, given[key]]),
  ) as Partial<Pick<T, Extract<keyof T, keyof GenerationParams>>>;
}

/**
 * The engine has something to work from: a style, lyrics, a reference or a source audio (Extract, Lego, Cover and Repaint need nothing
 * else). The page greys Create without it and the server refuses the request: one rule for both, or the page offers what fails.
 */
export function hasSongInput(f: { style?: string; lyrics?: string; referenceAudioUrl?: string; sourceAudioUrl?: string }): boolean {
  return [f.style, f.lyrics, f.referenceAudioUrl, f.sourceAudioUrl].some((value) => Boolean(value?.trim()));
}
