// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { usersApi } from '../services/api';
import { UserProfile } from './UserProfile';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null, refreshUser: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const profile = (username: string, extra: Record<string, unknown> = {}) =>
  ({ user: { id: username, username, bio: `bio of ${username}`, created_at: '2026-01-01', ...extra } }) as never;

describe('the profile page', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    localStorage.clear();
    vi.spyOn(usersApi, 'getPublicSongs').mockResolvedValue({ songs: [] } as never);
    vi.spyOn(usersApi, 'getPublicPlaylists').mockResolvedValue({ playlists: [] } as never);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

  const render = (username: string) => act(() => root.render(
    <I18nProvider><UserProfile username={username} onBack={vi.fn()} onPlaySong={vi.fn()} /></I18nProvider>,
  ));

  // Break: apply every answer, whichever profile is open by then.
  it('shows the profile opened last, even when the one before answers later', async () => {
    const answers: Record<string, (v: never) => void> = {};
    vi.spyOn(usersApi, 'getProfile').mockImplementation((u: string) => new Promise(r => { answers[u] = r; }) as never);
    render('alice');
    render('bob');
    await act(async () => { answers.bob(profile('bob')); });
    await act(async () => { answers.alice(profile('alice')); });
    expect(container.textContent).toContain('bio of bob');
    expect(container.textContent).not.toContain('bio of alice');
  });

  // Break: read a stored framing of 0 as "none" (the default 30 % comes back).
  it('keeps a banner framed at the very top', async () => {
    localStorage.setItem('ace-bannerPos:carol', '0');
    vi.spyOn(usersApi, 'getProfile').mockResolvedValue(profile('carol', { banner_url: '/b.jpg' }));
    render('carol');
    await act(async () => {});
    const banner = [...container.querySelectorAll<HTMLElement>('div')].find(d => d.style.backgroundImage.includes('/b.jpg'))!;
    expect(banner.style.backgroundPosition).toBe('center 0%');
  });
});
