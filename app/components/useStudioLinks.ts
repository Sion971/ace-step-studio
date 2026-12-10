// The Studio tab's links to the rest of the app: audio sent to the editor from a song menu or the stems window, the
// songs of a workspace for its selector, "Add an instrument" (a Lego generation handed back as one track), "Export to
// the library", and the editor's projects stored by the server. Moved from App.tsx as it was
// (docs/superpowers/plans/2026-12-04-app-split.md, task 6).
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Song, View } from '../types';
import { generateApi, songsApi, playlistsApi, settingsApi, studioProjectsApi } from '../services/api';
import { toSong } from '../services/songMapper';
import type { StudioInstrumentRequest } from './StudioPage';
import { durationToSeconds } from './studioBridge';
import { STUDIO_OPEN_EVENT } from './openInStudio';
import type { StudioIncoming, StudioIncomingItem } from './openInStudio';

/** Failed polls in a row (every 2 s: about a minute) before an instrument generation is given up. */
export const INSTRUMENT_POLL_FAILURES_MAX = 30;
/** An instrument generation without an end after this is given up (as the cover watch of the Create tab). */
export const INSTRUMENT_MAX_MS = 45 * 60 * 1000;

export interface StudioLinksDeps {
  token: string | null;
  refreshSongsList: () => Promise<boolean>;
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
  }, [setCurrentView]);

  // Songs of one named workspace, for the Studio tab's workspace selector.
  const loadStudioWorkspaceSongs = useCallback(async (workspaceId: string): Promise<Song[]> => {
    if (!token) return [];
    const res = await playlistsApi.getPlaylist(workspaceId, token);
    return (res.songs || []).map(toSong);
  }, [token]);

  // Studio tab, "Add an instrument": runs Lego on a song over its whole length, without mixing, and hands back the
  // audio of the new track only. No card is added to the Create view; the song list is refreshed when it is done.
  // The instrument generations being followed: stopped when the Studio's host unmounts.
  const instrumentStopsRef = useRef<Set<(why: Error) => void>>(new Set());
  useEffect(() => {
    const stops = instrumentStopsRef.current;
    return () => { [...stops].forEach(abandon => abandon(new Error('the Studio was closed'))); };
  }, []);

  const generateStudioInstrument = useCallback(async (req: StudioInstrumentRequest): Promise<string[]> => {
    if (!token) throw new Error('not signed in');
    const { song } = req;
    const seconds = durationToSeconds(song.duration);
    // The engine runs whatever model is loaded, whatever the request says (a Turbo model would clamp the steps to 8 and the
    // guidance to 1): Lego needs the Base model loaded first, as the model menu does.
    {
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
    // Followed like a job of the Create tab: one request at a time; a failed poll (the server restarting) does not end
    // it, INSTRUMENT_POLL_FAILURES_MAX in a row do; INSTRUMENT_MAX_MS without an end gives it up; the Studio's host
    // unmounting stops it.
    return await new Promise<string[]>((resolve, reject) => {
      const startedAt = Date.now();
      let busy = false;
      let failures = 0;
      const stop = () => { clearInterval(timer); instrumentStopsRef.current.delete(abandon); };
      // Given up here (too long, the Studio closed, the server silent): stopped on the server too, or it would go on
      // running on the card for nobody. A job the server itself ended needs no cancel (see `failed` below).
      const abandon = (why: Error, cancelOnServer = true) => {
        stop();
        if (cancelOnServer) {
          void fetch(`/api/generate/cancel/${job.jobId}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
        }
        reject(why);
      };
      instrumentStopsRef.current.add(abandon);
      const timer = setInterval(async () => {
        if (busy) return;
        if (Date.now() - startedAt > INSTRUMENT_MAX_MS) { abandon(new Error('the instrument took too long')); return; }
        busy = true;
        try {
          const st = await generateApi.getStatus(job.jobId, token);
          failures = 0;
          const p = Number(st.progress);
          req.onProgress?.(Number.isFinite(p) ? (p > 1 ? p / 100 : p) : undefined, st.stage);
          if (st.status === 'succeeded' && st.result) {
            stop();
            const urls = st.result.audioUrls || [];
            const stems = Math.max(1, Number((st.result as any).stemCount) || 1);
            void refreshSongsList();
            resolve(urls.slice(0, stems));
          } else if (st.status === 'failed') {
            abandon(new Error(st.error || 'generation failed'), false);
          }
        } catch (e) {
          failures += 1;
          if (failures >= INSTRUMENT_POLL_FAILURES_MAX) abandon(e instanceof Error ? e : new Error(String(e)));
        } finally {
          busy = false;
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
