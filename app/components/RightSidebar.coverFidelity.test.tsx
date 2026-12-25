// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { en } from '../i18n/en';
import { RightSidebar } from './RightSidebar';
import type { Song } from '../types';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cover = (params: Record<string, unknown>) => ({
  id: 'c1', title: 'Et si le temps revenait', userId: 'u1', style: 'ballad', lyrics: '[verse]\nla', coverUrl: '',
  duration: '2:31', createdAt: new Date(), tags: [], audioUrl: '/audio/c1.flac', isPublic: false,
  generationParams: { taskType: 'cover', sourceAudioUrl: '/audio/src.flac', sourceAudioTitle: 'Autres', ...params },
}) as unknown as Song;

describe('the Sources line of a cover', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const render = (s: Song) => act(() => root.render(<I18nProvider><RightSidebar onOpenVideo={() => {}} onAddToPlaylist={() => {}} onAddToWorkspace={() => {}} onDelete={() => {}} onReuse={() => {}} onUseAsReference={() => {}} onCoverSong={() => {}} song={s} /></I18nProvider>));

  it('shows the fidelity next to the cover strength', () => {
    render(cover({ audioCoverStrength: 0.15, coverNoiseStrength: 0.12 }));
    expect(container.textContent).toContain(`${en.audioCoverStrength} 15%`);
    expect(container.textContent).toContain(`${en.coverNoiseStrength} 12%`);
  });

  it('shows a fidelity of 0 too', () => {
    render(cover({ audioCoverStrength: 0.05, coverNoiseStrength: 0 }));
    expect(container.textContent).toContain(`${en.coverNoiseStrength} 0%`);
  });

  it('says nothing about fidelity for a song made before it was saved', () => {
    render(cover({ audioCoverStrength: 0.15 }));
    expect(container.textContent).not.toContain(`${en.coverNoiseStrength} `);
  });
});
