// The Studio tab's links to the rest of the app: audio sent to the editor from a song menu or the stems window, the
// songs of a workspace for its selector, "Add an instrument" (a Lego generation handed back as one track), "Export to
// the library", and the editor's projects stored by the server. Moved from App.tsx as it was
// (docs/superpowers/plans/2026-12-04-app-split.md, task 6).
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Song, View } from '../types';
import { generateApi, songsApi, playlistsApi, settingsApi, studioProjectsApi } from '../services/api';
import { toSong } from '../services/songMapper';
import type { StudioInstrumentRequest } from './StudioPage';
import { durationToSeconds } from './studioBridge';
import { STUDIO_OPEN_EVENT } from './openInStudio';
import type { StudioIncoming, StudioIncomingItem } from './openInStudio';

export interface StudioLinksDeps {
  token: string | null;
  refreshSongsList: () => Promise<void>;
  setCurrentView: (view: View) => void;
}

export function useStudioLinks({ token, refreshSongsList, setCurrentView }: StudioLinksDeps) {
  // "Edit the audio" / "Open all in the editor" (song menus, stems window): the Studio tab is the editor, it receives the audio.
  const [studioIncoming, setStudioIncoming] = useState<StudioIncoming | null>(null);
  useEffect(() => {
    let seq = 0;
    const onOpen = (e: Event) => {
      const items = (e as CustomEvent<{ items: StudioIncomingItem[] }>).detail?.items;
      if (!items || items.length === 0) return;
      setStudioIncoming({ id: Date.now() + (seq += 1), items });
      setCurrentView('studio');
      window.history.pushState({}, '', '/studio');
    };
    window.addEventListener(STUDIO_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(STUDIO_OPEN_EVENT, onOpen);
  }, []);

  // Songs of one named workspace, for the Studio tab's workspace selector.
  const loadStudioWorkspaceSongs = useCallback(async (workspaceId: string): Promise<Song[]> => {
    if (!token) return [];
    const res = await playlistsApi.getPlaylist(workspaceId, token);
    return (res.songs || []).map(toSong);
  }, [token]);

  // Studio tab, "Add an instrument": runs Lego on a song over its whole length, without mixing, and hands back the
  // audio of the new track only. No card is added to the Create view; the song list is refreshed when it is done.
  const generateStudioInstrument = useCallback(async (req: StudioInstrumentRequest): Promise<string[]> => {
    if (!token) throw new Error('not signed in');
    const { song } = req;
    const seconds = durationToSeconds(song.duration);
    // The engine runs whatever model is loaded, whatever the request says (a Turbo model would clamp the steps to 8 and the
    // guidance to 1): Lego needs the Base model loaded first, as the model menu does.
    try {
      const listRes = await fetch('/api/generate/models');
      const listed = ((await listRes.json()).models || []) as { name: string; is_active?: boolean }[];
      const info = listed.find((m) => m.name === req.model);
      if (!info?.is_active) {
        req.onProgress?.(undefined, 'model');
        const sw = await fetch('/api/generate/switch-model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ model: req.model }),
        });
        const swData = await sw.json().catch(() => ({} as { success?: boolean; error?: string }));
        if (!swData.success) throw new Error(swData.error || `model switch failed (HTTP ${sw.status})`);
      }
    } catch (e) {
      throw e instanceof Error ? e : new Error(String(e));
    }
    // Same defaults as the Create tab: its saved language and time signature (the engine would otherwise fall back to
    // "en" and "N/A", which is what made the Studio runs differ from a Create run on the same song).
    let saved: Record<string, unknown> = {};
    try { saved = await settingsApi.get(token); } catch { /* defaults below */ }
    const vocalLanguage = String(saved.vocalLanguage || 'en');
    const timeSignature = song.timeSignature || String(saved.timeSignature || '') || '4';
    const job = await generateApi.startGeneration({
      customMode: true,
      taskType: 'lego',
      trackName: req.trackName,
      sourceAudioUrl: song.audioUrl,
      sourceAudioTitle: song.title,
      repaintingStart: req.region ? req.region.start : 0,
      repaintingEnd: req.region ? req.region.end : -1,
      mixWithSource: false,
      title: `${song.title} - ${req.trackName}`,
      style: req.style,
      lyrics: '[Instrumental]',
      prompt: '[Instrumental]',
      instrumental: true,
      duration: seconds > 0 ? seconds : undefined,
      bpm: req.bpm,
      keyScale: req.keyScale,
      timeSignature,
      vocalLanguage,
      ditModel: req.model,
      inferenceSteps: 50,
      guidanceScale: req.guidance,
      shift: 1,
      useAdg: true,
      inferMethod: 'ode',
      samplerMode: 'euler',
      schedulerType: 'linear',
      batchSize: 1,
      randomSeed: req.seed === undefined,
      seed: req.seed,
      thinking: false,
      audioFormat: 'flac',
      cover: { ai: false },
    } as any, token);
    return await new Promise<string[]>((resolve, reject) => {
      const timer = setInterval(async () => {
        try {
          const st = await generateApi.getStatus(job.jobId, token);
          const p = Number(st.progress);
          req.onProgress?.(Number.isFinite(p) ? (p > 1 ? p / 100 : p) : undefined, st.stage);
          if (st.status === 'succeeded' && st.result) {
            clearInterval(timer);
            const urls = st.result.audioUrls || [];
            const stems = Math.max(1, Number((st.result as any).stemCount) || 1);
            refreshSongsList();
            resolve(urls.slice(0, stems));
          } else if (st.status === 'failed') {
            clearInterval(timer);
            reject(new Error(st.error || 'generation failed'));
          }
        } catch (e) {
          clearInterval(timer);
          reject(e);
        }
      }, 2000);
    });
  }, [token, refreshSongsList]);

  // Studio tab, "Export to the library": the mix made in the editor becomes a song of the library.
  const exportStudioMix = useCallback(async (file: File, title: string, duration: number, format?: 'wav' | 'flac' | 'mp3'): Promise<void> => {
    if (!token) throw new Error('not signed in');
    const { audioUrl } = await songsApi.uploadSongAudio(file, token, format);
    await songsApi.createSong({
      title,
      audioUrl,
      duration: Math.max(1, Math.round(duration)),
      lyrics: '',
      style: 'studio mix',
      tags: ['studio', 'mix'],
    }, token);
    await refreshSongsList();
  }, [token, refreshSongsList]);

  // Studio tab, projects: the editor's session stored by the server, bound to the signed-in user.
  const studioProjects = useMemo(() => token ? {
    list: () => studioProjectsApi.list(token),
    save: (file: Blob, name: string | undefined, id?: string) => studioProjectsApi.save(file, name, token, id),
    load: (id: string) => studioProjectsApi.load(id, token),
    remove: async (id: string) => { await studioProjectsApi.remove(id, token); },
    draft: {
      get: () => studioProjectsApi.getDraft(token),
      save: (file: Blob) => studioProjectsApi.saveDraft(file, token),
      load: () => studioProjectsApi.loadDraft(token),
      remove: () => studioProjectsApi.removeDraft(token),
    },
  } : undefined, [token]);

  return { studioIncoming, setStudioIncoming, loadStudioWorkspaceSongs, generateStudioInstrument, exportStudioMix, studioProjects };
}
