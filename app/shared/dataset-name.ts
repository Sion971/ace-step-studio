// shared/dataset-name.ts: the name of a dataset as the name of its file and of the folder of its songs, for the page and the server.
const INVALID_FILE_CHARS = /[\\/:*?"<>|]+/g;

export const DEFAULT_DATASET = 'my_lora_dataset';

/** Without what would lead to another folder or that a file name cannot hold; empty when nothing is left. */
export function safeDatasetFileName(name: string): string {
  return name.trim().replace(INVALID_FILE_CHARS, '_').replace(/^\.+|[. ]+$/g, '');
}
