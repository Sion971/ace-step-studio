import type { TranslationKey } from '../i18n/translations';
import { fillTemplate } from './fillTemplate';

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);

/** The server refused a job for want of room on the disk (services/disk-space.ts): what to tell the user. null for any other error. */
export function diskFullText(error: unknown, t: (key: TranslationKey) => string): string | null {
  const e = error as { code?: string; neededBytes?: number; freeBytes?: number } | null;
  if (e?.code !== 'disk_full' || typeof e.neededBytes !== 'number' || typeof e.freeBytes !== 'number') return null;
  return fillTemplate(t('diskFull'), { needed: gb(e.neededBytes), free: gb(e.freeBytes) });
}
