// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));
const api = vi.hoisted(() => Object.fromEntries(
  ['restoreStatus', 'restoreRoom', 'restoreConfirm', 'restoreCancel', 'goBack', 'forgetPrevious', 'sendBackup'].map((name) => [name, vi.fn()]),
));
vi.mock('../services/api', () => ({ backupApi: api }));
import { LibraryRestore } from './LibraryRestore';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const NOTHING = { checked: null, goingBackTo: null, asked: false, failed: null, previous: [] };
const CHECKED = { ...NOTHING, checked: { made: '2026-12-01T10:00:00Z', version: '3.6.2', songs: 212, playlists: 9, projects: 4, loras: ['a', 'b'], bytes: 3 * 1024 ** 3, withoutFile: 2 } };
let box: HTMLDivElement;
let root: Root;
const text = () => box.textContent!;
const press = (id: string) => act(async () => { box.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click(); });
const choose = async (file: File) => {
  const input = box.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
};
const render = async (status: object) => {
  api.restoreStatus.mockResolvedValue(status);
  await act(async () => { root.render(<I18nProvider><LibraryRestore /></I18nProvider>); });
};
beforeEach(() => {
  localStorage.setItem('language', 'en');
  Object.values(api).forEach((f) => f.mockReset());
  api.restoreRoom.mockResolvedValue({ ok: true });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

it('shows what the backup holds, then waits for the yes', async () => {
  await render(NOTHING);
  let answer: (s: object) => void = () => {};
  api.sendBackup.mockImplementation((_file: File, _token: string, progress: (n: number) => void) => { progress(0.42); return new Promise((r) => { answer = r; }); });
  await choose(new File(['x'], 'backup.tar'));
  expect(text()).toContain('42%');
  await act(async () => { answer(CHECKED); });
  for (const part of ['3.6.2', 'Songs: 212', 'LoRAs: 2', '3.0 GB', 'not in this backup: 2', en.restoreReplaces]) expect(text()).toContain(part);
  expect(api.restoreConfirm).not.toHaveBeenCalled();
  api.restoreConfirm.mockResolvedValue({ ...CHECKED, asked: true });
  await press('restore-confirm');
  expect(text()).toContain(en.restoreAsked);
  expect(box.querySelector('[data-testid="restore-confirm"]')).toBeNull();
  api.restoreCancel.mockResolvedValue(NOTHING);
  await press('restore-cancel');
  expect(box.querySelector('[data-testid="restore-library"]')).not.toBeNull();
});

it('says why a file is refused, and sends nothing when there is no room', async () => {
  await render(NOTHING);
  api.sendBackup.mockRejectedValue(Object.assign(new Error('x'), { code: 'not_a_backup' }));
  await choose(new File(['x'], 'photo.tar'));
  expect(box.querySelector('[role="alert"]')!.textContent).toBe(en.restoreNotBackup);
  api.sendBackup.mockClear();
  api.restoreRoom.mockRejectedValue(Object.assign(new Error('507'), { code: 'disk_full', neededBytes: 5 * 1024 ** 3, freeBytes: 1024 ** 3 }));
  await choose(new File(['x'], 'backup.tar'));
  expect(box.querySelector('[role="alert"]')!.textContent).toContain('5.0 GB needed, 1.0 GB free');
  expect(api.sendBackup).not.toHaveBeenCalled();
});

it('lists the library set aside, and deletes it only once confirmed', async () => {
  await render({ ...NOTHING, failed: 'EPERM', previous: [{ name: 'before-restore-1', at: '2026-12-29T10:00:00Z', bytes: 1024 ** 3 }] });
  expect(text()).toContain('EPERM');
  await act(async () => { box.querySelector<HTMLButtonElement>(`button[aria-label="${en.delete}"]`)!.click(); });
  expect(api.forgetPrevious).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain(en.restoreForgetConfirm);
  api.forgetPrevious.mockResolvedValue(NOTHING);
  const confirm = [...document.body.querySelectorAll('button')].filter((b) => b.textContent?.trim() === en.delete).at(-1)!;
  await act(async () => { confirm.click(); });
  expect(api.forgetPrevious).toHaveBeenCalledWith('before-restore-1', 'tok');
  expect(text()).not.toContain('EPERM');
});

it('a restore that failed is said, and the message can be closed', async () => {
  await render({ ...NOTHING, failed: 'EPERM' });
  expect(text()).toContain('EPERM');
  api.restoreCancel.mockResolvedValue(NOTHING);
  await press('restore-failed-close');
  expect(text()).not.toContain('EPERM');
});

it('says "network error" in the language of the page', async () => {
  await render(NOTHING);
  api.sendBackup.mockRejectedValue(new TypeError('Failed to fetch'));
  await choose(new File(['x'], 'backup.tar'));
  expect(text()).toContain(en.networkError);
  expect(text()).not.toContain('Failed to fetch');
});
