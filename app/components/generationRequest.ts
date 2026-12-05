// The request a generation sends to the server. Moved from useGenerationJobs.handleGenerate as it was, to be tested apart.
import type { GenerationParams } from '../types';
import type { GenerationParams as GenerationRequest } from '../services/api';

/** What the engine's language model answers for a description (POST /api/generate/create-sample). */
export interface LocalSampleReply {
  caption: string;
  lyrics: string;
  bpm: number;
  duration: number;
  keyScale: string;
  vocalLanguage: string;
  timeSignature: string;
  instrumental: boolean;
  status: string;
}

/**
 * The Simple view's song once the engine's language model has written it out from the description: a custom song with
 * its style, words and metadata; what the model left empty stays for the engine to pick.
 */
export function enrichFromSample(params: GenerationParams, sample: LocalSampleReply): GenerationParams {
  return {
    ...params,
    customMode: true,
    style: sample.caption,
    lyrics: sample.lyrics || '',
    instrumental: sample.instrumental,
    vocalLanguage: sample.vocalLanguage || params.vocalLanguage,
    bpm: sample.bpm > 0 ? sample.bpm : undefined,
    duration: sample.duration > 0 ? sample.duration : undefined,
    keyScale: sample.keyScale || undefined,
    timeSignature: sample.timeSignature || undefined,
    thinking: true,
    isFormatCaption: true,
  };
}

/**
 * What is sent: the song as enriched (the Simple view's model draft, else the panel's own), the settings as the panel
 * set them, the placeholder card and the workspace open at the click. generateApi.startGeneration sends only these
 * fields: a field the panel sets must be listed here (generationRequest.test.ts reads a real panel payload).
 */
export function buildGenerationRequest(
  params: GenerationParams,
  enrichedParams: GenerationParams,
  workspaceId: string | undefined,
): GenerationRequest {
  return {
    customMode: enrichedParams.customMode,
    songDescription: enrichedParams.songDescription,
    lyrics: enrichedParams.lyrics,
    style: enrichedParams.style,
    title: enrichedParams.title,
    instrumental: enrichedParams.instrumental,
    vocalLanguage: enrichedParams.vocalLanguage,
    duration: enrichedParams.duration && enrichedParams.duration > 0 ? enrichedParams.duration : undefined,
    bpm: enrichedParams.bpm,
    keyScale: enrichedParams.keyScale,
    timeSignature: enrichedParams.timeSignature,
    inferenceSteps: params.inferenceSteps,
    guidanceScale: params.guidanceScale,
    batchSize: params.batchSize,
    randomSeed: params.randomSeed,
    seed: params.seed,
    thinking: enrichedParams.thinking ?? params.thinking,
    enhance: params.enhance,
    audioFormat: params.audioFormat,
    inferMethod: params.inferMethod,
    shift: params.shift,
    lmTemperature: params.lmTemperature,
    lmCfgScale: params.lmCfgScale,
    lmTopK: params.lmTopK,
    lmTopP: params.lmTopP,
    lmNegativePrompt: params.lmNegativePrompt,
    lmBackend: params.lmBackend,
    lmModel: params.lmModel,
    referenceAudioUrl: params.referenceAudioUrl,
    sourceAudioUrl: params.sourceAudioUrl,
    referenceAudioTitle: params.referenceAudioTitle,
    sourceAudioTitle: params.sourceAudioTitle,
    audioCodes: params.audioCodes,
    repaintingStart: params.repaintingStart,
    repaintingEnd: params.repaintingEnd,
    instruction: params.instruction,
    audioCoverStrength: params.audioCoverStrength,
    taskType: params.taskType,
    useAdg: params.useAdg,
    cfgIntervalStart: params.cfgIntervalStart,
    cfgIntervalEnd: params.cfgIntervalEnd,
    customTimesteps: params.customTimesteps,
    useCotMetas: params.useCotMetas,
    useCotCaption: params.useCotCaption,
    useCotLanguage: params.useCotLanguage,
    autogen: params.autogen,
    constrainedDecodingDebug: params.constrainedDecodingDebug,
    allowLmBatch: params.allowLmBatch,
    getScores: params.getScores,
    getLrc: params.getLrc,
    scoreScale: params.scoreScale,
    lmBatchChunkSize: params.lmBatchChunkSize,
    trackName: params.trackName,
    completeTrackClasses: params.completeTrackClasses,
    mixWithSource: params.mixWithSource,
    mixStemLevel: params.mixStemLevel,
    isFormatCaption: enrichedParams.isFormatCaption ?? params.isFormatCaption,
    coverNoiseStrength: params.coverNoiseStrength,
    samplerMode: params.samplerMode as 'euler' | 'heun',
    schedulerType: params.schedulerType,
    velocityNormThreshold: params.velocityNormThreshold,
    velocityEmaFactor: params.velocityEmaFactor,
    mp3Bitrate: params.mp3Bitrate,
    mp3SampleRate: params.mp3SampleRate,
    enableNormalization: params.enableNormalization,
    normalizationDb: params.normalizationDb,
    fadeInDuration: params.fadeInDuration,
    fadeOutDuration: params.fadeOutDuration,
    latentShift: params.latentShift,
    latentRescale: params.latentRescale,
    repaintMode: params.repaintMode,
    repaintStrength: params.repaintStrength,
    ditModel: params.ditModel,
    // Fields the CreatePanel customPayload IIFE builds — must be mirrored
    // explicitly here because `generateApi.startGeneration` whitelists the
    // payload and any field not listed is silently dropped.
    prompt: params.prompt,
    dcwEnabled: params.dcwEnabled,
    dcwMode: params.dcwMode,
    dcwScaler: params.dcwScaler,
    dcwHighScaler: params.dcwHighScaler,
    dcwWavelet: params.dcwWavelet,
    retakeSeed: params.retakeSeed,
    retakeVariance: params.retakeVariance,
    flowEditMorph: params.flowEditMorph,
    flowEditSourceCaption: params.flowEditSourceCaption,
    flowEditSourceLyrics: params.flowEditSourceLyrics,
    flowEditNMin: params.flowEditNMin,
    flowEditNMax: params.flowEditNMax,
    flowEditNAvg: params.flowEditNAvg,
    loraLoaded: params.loraLoaded,
    // OpenRouter — model id used for the AI lyric/caption run (persisted on song row).
    openrouterModel: params.openrouterModel,
    // Local AI cover request, mirrored to the backend.
    cover: params.cover,
    // Pre-created placeholder card id (instant feedback at click time).
    _tempId: params._tempId,
    // The workspace open at the click: the server files the finished songs in it.
    workspaceId,
  };
}
