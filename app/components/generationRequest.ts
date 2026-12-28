// The request a generation sends to the server. Moved from useGenerationJobs.handleGenerate as it was, to be tested apart.
import type { GenerationParams } from '../types';
import { generationFields, type GenerationParams as GenerationRequest } from '../shared/generation-params';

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
 * What is sent: the settings as the panel set them, the song as enriched (the Simple view's model draft, else the
 * panel's own) and the workspace open at the click. The fields are those of shared/generation-params.ts.
 */
export function buildGenerationRequest(
  params: GenerationParams,
  enrichedParams: GenerationParams,
  workspaceId: string | undefined,
): GenerationRequest {
  const { customMode, songDescription, lyrics, style, title, instrumental, vocalLanguage, duration, bpm, keyScale, timeSignature } = enrichedParams;
  return {
    ...generationFields(params),
    customMode, songDescription, lyrics, style, title, instrumental, vocalLanguage, bpm, keyScale, timeSignature,
    duration: duration && duration > 0 ? duration : undefined,
    thinking: enrichedParams.thinking ?? params.thinking,
    isFormatCaption: enrichedParams.isFormatCaption ?? params.isFormatCaption,
    workspaceId,
  };
}
