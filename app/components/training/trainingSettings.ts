/**
 * The settings of the training tab, kept in the browser. The tab is unmounted when left: a run paused, then resumed after a song was made,
 * went on with the default number of epochs, rate and folder.
 *
 * The checkpoint to resume is not kept: the next LoRA would start from the former one. A paused run gives it back by itself (TrainTab).
 */
const STORAGE_KEY = 'ace-training-settings';
export const DEFAULT_OUTPUT_FOLDER = './lora_output';

export interface RememberedSettings {
  params: Record<string, unknown>;
  presetId?: string;
  /** The rate to give back when Prodigy is left. */
  rateBeforeProdigy?: number;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function rememberedSettings(): RememberedSettings | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!isObject(kept) || !isObject(kept.params)) return null;
    return {
      params: kept.params,
      presetId: typeof kept.presetId === 'string' ? kept.presetId : undefined,
      rateBeforeProdigy: typeof kept.rateBeforeProdigy === 'number' ? kept.rateBeforeProdigy : undefined,
    };
  } catch {
    return null; // unreadable, or storage refused by the browser
  }
}

/** `defaults` with what was kept, as far as it is a setting of today and of the same kind. */
export function withRemembered<T extends object>(defaults: T, kept = rememberedSettings()): T {
  const params = kept?.params ?? {};
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) =>
    [key, Object.hasOwn(params, key) && typeof params[key] === typeof value ? params[key] : value])) as T;
}

export function rememberSettings({ params, ...rest }: RememberedSettings): void {
  const { resumeCheckpoint: _checkpoint, tensorDir: _tensors, ...kept } = params; // the tensor folder is kept by tensorFolder.ts
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ params: kept, ...rest }));
  } catch {
    /* storage refused by the browser: the defaults are proposed next time */
  }
}

/** The folder the last training was set to write to. */
export function trainingOutputFolder(): string {
  return withRemembered({ outputDir: DEFAULT_OUTPUT_FOLDER }).outputDir.trim() || DEFAULT_OUTPUT_FOLDER;
}
