import { expect, it } from 'vitest';
import { fr } from '../i18n/fr';
import { diskFullText } from './diskFull';

it('says what is needed and what is left, in the language of the page, and leaves the other errors alone', () => {
  const t = (key: string) => (fr as Record<string, string>)[key];
  const error = Object.assign(new Error('507: Not enough room'), { code: 'disk_full', neededBytes: 10.5 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 });
  expect(diskFullText(error, t)).toBe('Pas assez de place sur le disque : il faut 10.5 Go, il en reste 3.0. Rien n’a été lancé.');
  expect(diskFullText(new Error('x'), t)).toBeNull();
  expect(diskFullText(null, t)).toBeNull();
});
