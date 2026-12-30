// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { UserAvatar } from './UserAvatar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('shows the picture, or the first letter without one or when it cannot be read', async () => {
  const box = document.createElement('div');
  const root = createRoot(box);
  const draw = (url?: string | null) => act(async () => { root.render(<UserAvatar name="élise" url={url} className="w-8" />); });
  await draw(null);
  expect([box.textContent, box.querySelector('img')]).toEqual(['É', null]);
  await draw('/audio/me.png');
  expect(box.querySelector('img')!.getAttribute('src')).toBe('/audio/me.png');
  await act(async () => { box.querySelector('img')!.dispatchEvent(new Event('error')); });
  expect([box.textContent, box.querySelector('img')]).toEqual(['É', null]);
  await draw('/audio/other.png'); // another picture has its chance
  expect(box.querySelector('img')).not.toBeNull();
  await act(async () => { root.unmount(); });
});

it('no screen asks another site for a picture', () => {
  const found = readdirSync(__dirname).filter((f) => f.endsWith('.tsx') && !f.includes('.test.')).filter((f) => /src=\{[^\n]*https?:\/\//.test(readFileSync(path.join(__dirname, f), 'utf8')));
  expect(found).toEqual([]);
});
