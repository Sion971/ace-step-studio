// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { usersApi } from '../services/api';
import { en } from '../i18n/en';
import { UserProfile } from './UserProfile';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'dan', username: 'dan' }, token: 'tok', refreshUser: vi.fn(async () => {}) }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('saving one\'s profile', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    vi.spyOn(usersApi, 'getProfile').mockResolvedValue({ user: { id: 'dan', username: 'dan', bio: 'hi', avatar_url: null, banner_url: null, created_at: '2026-01-01' } } as never);
    vi.spyOn(usersApi, 'getPublicSongs').mockResolvedValue({ songs: [] } as never);
    vi.spyOn(usersApi, 'getPublicPlaylists').mockResolvedValue({ playlists: [] } as never);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

  // Break: compare the avatar and banner fields with the stored null as they are ('' !== null).
  it('sends only what changed: no empty avatar or banner over none', async () => {
    const update = vi.spyOn(usersApi, 'updateProfile').mockResolvedValue({} as never);
    await act(async () => { root.render(<I18nProvider><UserProfile username="dan" onBack={vi.fn()} onPlaySong={vi.fn()} /></I18nProvider>); });
    await act(async () => { container.querySelector<HTMLButtonElement>(`button[title="${en.editBanner}"]`)!.click(); });
    const save = [...document.querySelectorAll('button')].find(b => b.textContent === en.saveChanges)!;
    await act(async () => { save.click(); });
    expect(update).toHaveBeenCalledWith({ bio: 'hi' }, 'tok');
  });

  it('a framing given up goes back to the one kept, the very top included', async () => {
    localStorage.setItem('ace-bannerPos:dan', '0');
    vi.mocked(usersApi.getProfile).mockResolvedValue({ user: { id: 'dan', username: 'dan', bio: '', avatar_url: null, banner_url: '/audio/b.jpg', created_at: '2026-01-01' } } as never);
    await act(async () => { root.render(<I18nProvider><UserProfile username="dan" onBack={vi.fn()} onPlaySong={vi.fn()} /></I18nProvider>); });
    const banner = () => [...container.querySelectorAll<HTMLElement>('[style]')].map((e) => e.style.backgroundPosition).find(Boolean)!;
    const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text || b.title === text)!;
    expect(banner()).toContain('0%');
    const before = banner();
    await act(async () => { button(en.reframeBanner).click(); });
    await act(async () => { button(en.cancel).click(); });
    expect(banner()).toBe(before);
    localStorage.clear();
  });
});
