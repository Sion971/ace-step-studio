/**
 * The folder of preprocessed tensors, shared by the dataset tab (which writes it) and the training tab (which reads it).
 * Both are unmounted when left, so the folder is kept in the browser as it is
 * typed: reading it ("Load") needs the engine, which may still be starting.
 */
const DEFAULT_TENSOR_FOLDER = './datasets/preprocessed_tensors';
const STORAGE_KEY = 'ace-training-tensor-folder';

/** The last folder given, or null when none was. */
export function rememberedTensorFolder(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY) || null;
  } catch {
    return null; // storage refused by the browser
  }
}

export function initialTensorFolder(): string {
  return rememberedTensorFolder() ?? DEFAULT_TENSOR_FOLDER;
}

export function rememberTensorFolder(folder: string): void {
  try {
    if (folder.trim()) localStorage.setItem(STORAGE_KEY, folder.trim());
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage refused by the browser: the default folder is proposed next time */
  }
}
