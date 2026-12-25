// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { songsApi } from '../services/api';
import { en } from '../i18n/en';
import { RightSidebar } from './RightSidebar';
import type { Song } from '../types';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const song = (id: string, title: string) => ({
  id, title, userId: 'u1', style: 'pop', lyrics: '[verse]\nla la', coverUrl: '', duration: '1:00', createdAt: new Date(), tags: [],
  audioUrl: `/audio/${id}.mp3`, isPublic: true,
}) as unknown as Song;

describe('realigning the lyrics, then opening another song', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

  // Break: set the result line whatever song is open when Whisper answers.
  it('keeps the result for the realigned song, not the one open now', async () => {
    let answer: (r: { lrcContent: string; heardLines: number; totalLines: number }) => void = () => {};
    vi.spyOn(songsApi, 'realignLyrics').mockImplementation(() => new Promise(r => { answer = r; }) as never);
    const onSongUpdate = vi.fn();
    const render = (s: Song) => act(() => root.render(<I18nProvider><RightSidebar onOpenVideo={() => {}} onAddToPlaylist={() => {}} onAddToWorkspace={() => {}} onDelete={() => {}} onReuse={() => {}} onUseAsReference={() => {}} onCoverSong={() => {}} song={s} onSongUpdate={onSongUpdate} /></I18nProvider>));
    render(song('a', 'First'));
    const button = () => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(en.realignLyrics) || b.textContent?.includes(en.realignLyricsRunning))!;
    await act(async () => { button().click(); });
    render(song('b', 'Second'));
    await act(async () => { answer({ lrcContent: '[00:01.00]la la', heardLines: 1, totalLines: 1 }); });
    expect(onSongUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', lrcContent: '[00:01.00]la la' }));
    const done = en.realignLyricsDone.replace('{heard}', '1').replace('{total}', '1');
    expect(container.textContent).not.toContain(done);
    expect(button().disabled).toBe(false); // the second song can be realigned
  });
});
