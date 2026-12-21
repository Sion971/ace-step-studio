/**
 * Generation through the engine's JSON route (ACE-Step-1.5/acestep/studio_api): named fields in, named results out.
 *
 * It replaces the engine page's button (/generation_wrapper through @gradio/client: 79 values in a fixed order, results read
 * by position).
 */
import { runEngineTask, type EngineTaskOptions } from './engine-task.js';

export interface EngineGenerationResult {
  audio_paths: string[];
  files: string[];
  generation_info: string;
  status: string;
  seed: string;
  lrcs: string[];
  scores: string[];
}

export type RunOptions = Omit<EngineTaskOptions, 'what'>;

export async function runEngineGeneration(body: Record<string, unknown>, options: RunOptions): Promise<EngineGenerationResult> {
  return runEngineTask<EngineGenerationResult>('/v1/studio/generate', body, { ...options, what: 'generation' });
}
