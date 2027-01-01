// The request a generation sends to the server. Moved from useGenerationJobs.handleGenerate as it was, to be tested apart.
import type { GenerationParams } from '../types';
import { generationFields, type GenerationParams as GenerationRequest } from '../shared/generation-params';

/**
 * What is sent: the settings as the panel set them and the workspace open at the click. The fields are those of
 * shared/generation-params.ts.
 */
export function buildGenerationRequest(params: GenerationParams, workspaceId: string | undefined): GenerationRequest {
  return {
    ...(generationFields(params) as GenerationRequest),
    duration: params.duration && params.duration > 0 ? params.duration : undefined,
    workspaceId,
  };
}
