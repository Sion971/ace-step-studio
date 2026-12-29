// The generations asked from the Studio: the click on Create (placeholder card, pending count, pre-flight cancel),
// the request to the server, the polling of each job until it is done, failed or cancelled, the cover made after the
// audio, and the jobs picked up again after a reload. Moved from App.tsx as it was
// (docs/superpowers/plans/2026-12-04-app-split.md, task 3).
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Song, GenerationParams, View } from '../types';
import { generateApi, getCoverUrl } from '../services/api';
import { parseServerDate } from '../utils/serverDate';
import { buildGenerationRequest, enrichFromSample } from './generationRequest';
import type { ToastType } from './Toast';
import type { TranslationKey } from '../i18n/translations';

/** A job's status request without an answer after this counts as a failed poll. */
export const JOB_POLL_TIMEOUT_MS = 10_000;
/** Failed polls in a row (every 2 s: about a minute) before a job is given up. */
export const JOB_POLL_FAILURES_MAX = 30;

export interface GenerationJobsDeps {
  token: string | null;
  isAuthenticated: boolean;
  user: { username?: string } | null;
  t: (key: TranslationKey) => string;
  setSongs: React.Dispatch<React.SetStateAction<Song[]>>;
  setSelectedSong: (song: Song | null) => void;
  setShowRightSidebar: (show: boolean) => void;
  setShowUsernameModal: (show: boolean) => void;
  setCurrentView: (view: View) => void;
  setMobileShowList: (show: boolean) => void;
  showToast: (message: string, type?: ToastType) => void;
  refreshSongsList: () => Promise<boolean>;
  /** Refs, not values: the polling reads them when a job ends, long after the click. */
  activeWorkspaceIdRef: React.MutableRefObject<string | undefined>;
  refreshWorkspaceSongIdsRef: React.MutableRefObject<(() => Promise<void>) | null>;
  refreshActiveWorkspaceSongIdsRef: React.MutableRefObject<((id: string) => Promise<void>) | null>;
}

export function useGenerationJobs({
  token, isAuthenticated, user, t, setSongs, setSelectedSong, setShowRightSidebar, setShowUsernameModal, setCurrentView,
  setMobileShowList, showToast, refreshSongsList, activeWorkspaceIdRef, refreshWorkspaceSongIdsRef,
  refreshActiveWorkspaceSongIdsRef,
}: GenerationJobsDeps) {
  const [isGenerating, setIsGenerating] = useState(false);
  // The workspace open when each card was clicked (sent with its request), by card id.
  const tempWorkspaceRef = useRef<Map<string, string | undefined>>(new Map());
  // Track multiple concurrent generation jobs
  const activeJobsRef = useRef<Map<string, { tempId: string; pollInterval: ReturnType<typeof setInterval> }>>(new Map());
  const [activeJobCount, setActiveJobCount] = useState(0);

  // FIFO drain barrier — handlers awaiting it block until the active-jobs
  // queue is empty. Used by CreatePanel to chain LLM pre-flight calls behind
  // the previous track's full completion (LLM + audio + cover) — that's the
  // user's "queue" mental model: gen N+1 starts only after gen N is done.
  const queueDrainResolversRef = useRef<Array<() => void>>([]);
  const waitForJobsToDrain = useCallback((): Promise<void> => {
    if (activeJobsRef.current.size === 0) return Promise.resolve();
    return new Promise((resolve) => {
      queueDrainResolversRef.current.push(resolve);
    });
  }, []);
  const drainQueueWaiters = useCallback(() => {
    if (activeJobsRef.current.size !== 0) return;
    const waiters = queueDrainResolversRef.current;
    queueDrainResolversRef.current = [];
    waiters.forEach((r) => r());
  }, []);

  // "Pending click" counter — bumped synchronously the moment the user
  // clicks Создать, so the button shows N/10 instantly even before the LLM
  // pre-flight completes. Decremented when the click hands off to a real
  // active job (beginPollingJob has registered it in activeJobsRef).
  const [pendingClickCount, setPendingClickCount] = useState(0);
  const incrementPendingClicks = useCallback((n = 1) => setPendingClickCount(c => c + n), []);

  // Pre-flight AbortController registry, keyed by the placeholder card's
  // tempId. CreatePanel registers a controller right before it starts the
  // OpenRouter pre-flight call; the cancel buttons (single + cancel-all)
  // pull from here to actually abort the in-flight HTTP request, otherwise
  // the user's only escape is reloading the page (the Promise chain that
  // park clicks via `waitForJobsToDrain` doesn't have an abort path of
  // its own — see handoff "Open issue #1").
  const preflightAbortersRef = useRef<Map<string, AbortController>>(new Map());
  const registerPreflightAbort = useCallback((tempId: string, ac: AbortController) => {
    preflightAbortersRef.current.set(tempId, ac);
  }, []);
  const unregisterPreflightAbort = useCallback((tempId: string) => {
    preflightAbortersRef.current.delete(tempId);
  }, []);
  const decrementPendingClicks = useCallback((n = 1) => setPendingClickCount(c => Math.max(0, c - n)), []);

  // Instant temp-song factory — called from CreatePanel at click time so the
  // user sees a card in the list IMMEDIATELY, then it's promoted with real
  // data when LLM pre-flight + POST complete. Returns the tempId so the
  // caller can stash it on the eventual `onGenerate` payload (`_tempId`).
const createTempSongForClick = useCallback((descriptionPreview: string, ditModel?: string): string => {
    const tempId = `temp_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const workspaceId = activeWorkspaceIdRef.current;
    tempWorkspaceRef.current.set(tempId, workspaceId);
    const tempSong: Song = {
      id: tempId,
      workspaceId,
      title: descriptionPreview.slice(0, 60) || (t('generating') || 'Generating…'),
      lyrics: '',
      style: '',
      coverUrl: getCoverUrl(tempId),
      duration: '--:--',
      createdAt: new Date(),
      isGenerating: true,
      // Renseigné dès la création : sans lui la carte affiche « Unknown »
      // alors que l'utilisateur est connu côté client.
      creator: user?.username,
      // Le modèle est connu de CreatePanel au moment du clic ; sans lui la
      // carte affiche le repli « XL » de getModelDisplayName.
      ditModel,
      // Use the i18n key — SongList renders via t(song.stage) || song.stage.
      stage: 'stageWaitingInQueue',
      tags: ['queued'],
      isPublic: true,
    };
    setSongs(prev => [tempSong, ...prev]);
    return tempId;
  }, [t, user, activeWorkspaceIdRef, setSongs]);

  // Update placeholder fields as LLM streams data, e.g. style/lyrics.
  const updateTempSongForClick = useCallback((tempId: string, patch: Partial<Song>) => {
    setSongs(prev => prev.map(s => s.id === tempId ? { ...s, ...patch } : s));
  }, [setSongs]);

  // Failure path — drop the placeholder so the user doesn't see a stuck "Queued…"
  // BUT only if the card is still a placeholder (no `jobId` yet). Once App.tsx
  // handleGenerate has POSTed and beginPollingJob set jobId on the song, the
  // card represents a real running backend job — wiping it would leave the
  // user with audio gen running invisibly. Skip in that case.
  const removeTempSongForClick = useCallback((tempId: string) => {
    tempWorkspaceRef.current.delete(tempId);
    setSongs(prev => prev.filter(s => {
      if (s.id !== tempId) return true;
      // Promoted to active job → keep
      if (s.jobId) return true;
      return false;
    }));
  }, [setSongs]);

  // Cleanup active jobs on unmount
  useEffect(() => {
    const jobs = activeJobsRef.current; // the same Map for the hook's whole life
    return () => {
      // Clear all polling intervals when component unmounts
      jobs.forEach(({ pollInterval }) => {
        clearInterval(pollInterval);
      });
      jobs.clear();
    };
  }, []);

  // Helper to cleanup a job and check if all jobs are done
  const cleanupJob = useCallback((jobId: string, tempId: string) => {
    const jobData = activeJobsRef.current.get(jobId);
    if (jobData) {
      clearInterval(jobData.pollInterval);
      activeJobsRef.current.delete(jobId);
    }

    // Remove temp song
    setSongs(prev => prev.filter(s => s.id !== tempId));

    // Update active job count
    setActiveJobCount(activeJobsRef.current.size);

    // If no more active jobs, set isGenerating to false
    if (activeJobsRef.current.size === 0) {
      setIsGenerating(false);
    }
    drainQueueWaiters();
  }, [drainQueueWaiters, setSongs]);

  // Cancel a single generation. The `id` may be either:
  //  - a backend jobId (track is past pre-flight, audio gen is running) → POST /cancel
  //  - a pre-flight tempId (still in OpenRouter LLM call, no jobId yet)  → abort the
  //    registered AbortController, drop the placeholder card, release slot
  //
  // We unify both paths under one handler because the SongList row only knows
  // `song.id` (= tempId) and `song.jobId`; a pre-flight card has tempId but
  // no jobId, so the cancel button passes whatever it has and we figure it
  // out here.
  const cancelGeneration = useCallback(async (id: string) => {
    if (!token) return;

    // First check: is this a pre-flight tempId? If so, abort and bail —
    // there's no backend job yet to call /cancel on.
    const preflightAc = preflightAbortersRef.current.get(id);
    if (preflightAc) {
      preflightAc.abort();
      preflightAbortersRef.current.delete(id);
      // Mark the placeholder as cancelled so the user can hit Reset (X)
      // to remove it. Same pattern as the audio-cancel branch below.
      setSongs(prev => prev.map(s =>
        s.id === id ? { ...s, isGenerating: false, stage: 'cancelled' } : s
      ));
      // Release the slot the click claimed; without this the N/10 badge
      // stays inflated.
      decrementPendingClicks(1);
      // Wake any other parked pre-flight in the FIFO chain so it can take
      // its turn. The chain itself doesn't re-enter `waitForJobsToDrain`
      // for the same click, but other queued clicks may be waiting.
      drainQueueWaiters();
      return;
    }

    // Otherwise treat as a backend jobId.
    try {
      await fetch(`/api/generate/cancel/${id}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch { /* ignore */ }

    // Stop polling but keep the card (user can click "Reset" next).
    // Remove the job from activeJobsRef so waitForJobsToDrain can resolve;
    // without this, the cancelled job sits there forever blocking every
    // subsequent click's pre-flight from starting.
    const jobData = activeJobsRef.current.get(id);
    if (jobData) {
      clearInterval(jobData.pollInterval);
      activeJobsRef.current.delete(id);
      setActiveJobCount(activeJobsRef.current.size);
      if (activeJobsRef.current.size === 0) setIsGenerating(false);
      drainQueueWaiters();
      // Mark song as cancelled (not generating, show reset option)
      setSongs(prev => prev.map(s =>
        s.id === jobData.tempId ? { ...s, isGenerating: false, stage: 'cancelled' } : s
      ));
    }
  }, [token, drainQueueWaiters, decrementPendingClicks, setSongs]);

  // Reset a single job — hard cancel (interrupt Gradio GPU + remove card).
  // `id` may be either a backend jobId or a pre-flight tempId (placeholder
  // that was already cancelled at pre-flight time and now sits with stage
  // 'cancelled'). Pre-flight reset is just card removal — there's no GPU
  // job to interrupt.
  const resetSingleJob = useCallback(async (id: string) => {
    if (!token) return;

    const jobData = activeJobsRef.current.get(id);

    // Pre-flight tempId path — no Gradio call, just drop the card.
    if (!jobData) {
      // Defensive: if the placeholder still has an aborter (user clicks
      // Reset on a card that was never cancelled), abort it now.
      const ac = preflightAbortersRef.current.get(id);
      if (ac) {
        ac.abort();
        preflightAbortersRef.current.delete(id);
      }
      tempWorkspaceRef.current.delete(id);
      // A card cancelled once its job was known sends the job's id, not its own
      setSongs(prev => prev.filter(s => s.id !== id && !(s.jobId === id && s.stage === 'cancelled')));
      drainQueueWaiters();
      return;
    }

    // Real-job path — send cancel to Gradio to interrupt diffusion
    try {
      await fetch('/api/generate/reset', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch { /* ignore */ }

    // Its polling stops with it: the server marks the job failed ("Reset by user"), which a polling left running would
    // show as an error every 2 s.
    clearInterval(jobData.pollInterval);
    activeJobsRef.current.delete(id);
    setSongs(prev => prev.filter(s => s.id !== jobData.tempId));
    setActiveJobCount(activeJobsRef.current.size);
    if (activeJobsRef.current.size === 0) {
      setIsGenerating(false);
    }
    // Wake parked pre-flight clicks — without this the FIFO chain hangs
    // forever and the next click never fires its LLM.
    drainQueueWaiters();
  }, [token, drainQueueWaiters, setSongs]);

  // Cancel all generation jobs
  const cancelAllGenerations = useCallback(async () => {
    if (!token) return;
    try {
      await fetch('/api/generate/cancel-all', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch { /* ignore */ }

    // Abort every in-flight pre-flight LLM call. Without this, an
    // OpenRouter request that's already 15 s into its 60 s response
    // would still complete after Cancel-all, fire `onGenerate`, and spawn
    // a new audio job — i.e. cancel-all wouldn't actually cancel.
    preflightAbortersRef.current.forEach(ac => ac.abort());
    preflightAbortersRef.current.clear();

    // Clean up all active jobs
    activeJobsRef.current.forEach(({ pollInterval }) => {
      clearInterval(pollInterval);
    });
    const tempIds = new Set([...activeJobsRef.current.values()].map(j => j.tempId));
    activeJobsRef.current.clear();
    // Drop both active-job placeholders AND any pre-flight cards still in
    // the songs[] (they have isGenerating=true but no jobId yet — match by
    // `isGenerating && !jobId` so we don't accidentally remove songs that
    // legitimately just finished).
    setSongs(prev => prev.filter(s => !tempIds.has(s.id) && !(s.isGenerating && !s.jobId)));
    setActiveJobCount(0);
    setIsGenerating(false);
    // Wake up any pre-flight clicks that were waiting for this drained queue.
    // Without this, after cancel-all the FIFO chain stays parked forever and
    // the next click hangs on waitForJobsToDrain → no LLM ever fires.
    drainQueueWaiters();
    // Reset the visual click-pending counter too — same reasoning.
    setPendingClickCount(0);
  }, [token, drainQueueWaiters, setSongs]);

  // Hard reset — cancel + interrupt GPU generation
  const resetGeneration = useCallback(async () => {
    if (!token) return;
    try {
      await fetch('/api/generate/reset', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch { /* ignore */ }

    // Abort every in-flight pre-flight LLM call (same reason as in
    // cancelAllGenerations — without this, the OR request keeps running
    // and would spawn a new audio job after Reset-all).
    preflightAbortersRef.current.forEach(ac => ac.abort());
    preflightAbortersRef.current.clear();

    // Clean up all active jobs
    activeJobsRef.current.forEach(({ pollInterval }) => {
      clearInterval(pollInterval);
    });
    const tempIds = new Set([...activeJobsRef.current.values()].map(j => j.tempId));
    activeJobsRef.current.clear();
    // Drop active-job placeholders AND any pre-flight cards (no jobId yet).
    setSongs(prev => prev.filter(s => !tempIds.has(s.id) && !(s.isGenerating && !s.jobId)));
    setActiveJobCount(0);
    setIsGenerating(false);
    // Mirror cancelAllGenerations: wake parked pre-flight clicks and reset the
    // visual click-pending counter. Without this, after Reset-all the FIFO
    // chain stays parked forever and the next click hangs on
    // waitForJobsToDrain → no LLM ever fires; the N/10 badge also gets stuck
    // showing whatever pendingClickCount was at the moment of reset.
    drainQueueWaiters();
    setPendingClickCount(0);
  }, [token, drainQueueWaiters, setSongs]);

  // The AI cover is made by the server AFTER the audio is done, so the job polling above has already stopped when it
  // lands. Keep asking the job (cheap) until the server says the cover is no longer pending, then reload the list.
  const coverWatchersRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  useEffect(() => {
    const watchers = coverWatchersRef.current;
    return () => {
      watchers.forEach((timer) => clearInterval(timer));
      watchers.clear();
    };
  }, []);
  const watchCover = useCallback((jobId: string) => {
    if (!token || coverWatchersRef.current.has(jobId)) return;
    const startedAt = Date.now();
    const stop = () => {
      clearInterval(timer);
      coverWatchersRef.current.delete(jobId);
    };
    const timer = setInterval(async () => {
      try {
        const st = await generateApi.getStatus(jobId, token);
        // 45 minutes is above the server's own 30-minute wait for a free GPU plus the model load.
        if (st.coverPending && Date.now() - startedAt < 45 * 60 * 1000) return;
        stop();
        await refreshSongsList();
      } catch {
        stop();
      }
    }, 4000);
    coverWatchersRef.current.set(jobId, timer);
  }, [token, refreshSongsList]);

  // A list reload that failed just as a job ended: asked again every 2 s (up to JOB_POLL_FAILURES_MAX times, one at a time).
  const refreshRetryRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (refreshRetryRef.current) clearInterval(refreshRetryRef.current); }, []);
  const retryRefreshUntilShown = useCallback(() => {
    if (refreshRetryRef.current) return; // one retry loop serves every job that ended meanwhile
    let tries = 0;
    let busy = false;
    const stop = () => { if (refreshRetryRef.current) clearInterval(refreshRetryRef.current); refreshRetryRef.current = null; };
    refreshRetryRef.current = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        tries += 1;
        if ((await refreshSongsList()) || tries >= JOB_POLL_FAILURES_MAX) stop();
      } finally {
        busy = false;
      }
    }, 2000);
  }, [refreshSongsList]);

  // A job is followed for minutes, by an interval made once: it reads the current t and showToast through these, so a
  // message shows in the language chosen since the job started.
  const tRef = useRef(t);
  tRef.current = t;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const beginPollingJob = useCallback((jobId: string, tempId: string) => {
    if (!token) return;
    if (activeJobsRef.current.has(jobId)) return;

    // One status request at a time; a request without an answer within JOB_POLL_TIMEOUT_MS counts as a failed poll. A
    // failed poll (the server restarting, the network) does not end the job: the generation goes on on the server. Only
    // JOB_POLL_FAILURES_MAX failures in a row (about a minute) give it up, with a message.
    let busy = false;
    let failures = 0;
    const pollInterval = setInterval(async () => {
      if (busy) return;
      busy = true;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const status = await Promise.race([
          generateApi.getStatus(jobId, token),
          new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('no answer')), JOB_POLL_TIMEOUT_MS); }),
        ]);
        failures = 0;
        const normalizedProgress = Number.isFinite(Number(status.progress))
          ? (Number(status.progress) > 1 ? Number(status.progress) / 100 : Number(status.progress))
          : undefined;

        setSongs(prev => {
          const song = prev.find(s => s.id === tempId);
          if (!song) return prev;
          const newQueuePos = status.status === 'queued' ? status.queuePosition : undefined;
          const newProgress = normalizedProgress ?? song.progress;
          const newStage = status.stage ?? song.stage;
          // Skip update if nothing changed to avoid unnecessary re-renders
          if (newProgress === song.progress && newStage === song.stage && newQueuePos === song.queuePosition) {
            return prev;
          }
          return prev.map(s => {
            if (s.id !== tempId) return s;
            return { ...s, queuePosition: newQueuePos, progress: newProgress, stage: newStage };
          });
        });

        if (status.status === 'succeeded' && status.result) {
          cleanupJob(jobId, tempId);
          // The server may have filed the songs in a workspace: know it before they show, or they flash in "My workspace".
          await refreshWorkspaceSongIdsRef.current?.();
          const openWorkspace = activeWorkspaceIdRef.current;
          if (openWorkspace) await refreshActiveWorkspaceSongIdsRef.current?.(openWorkspace);
          // The card is gone by now: if the list cannot be read at this very moment (a cut), the song would only show at
          // the next reload. Ask again every 2 s, as the polling does.
          if (!(await refreshSongsList())) retryRefreshUntilShown();
          if (status.coverPending) watchCover(jobId);

          if (window.innerWidth < 768) {
            setMobileShowList(true);
          }
        } else if (status.status === 'failed') {
          cleanupJob(jobId, tempId);
          console.error(`Job ${jobId} failed:`, status.error);
          const err = status.error || 'Unknown error';
          if (err.includes('VRAM') || err.includes('Insufficient free')) {
            showToastRef.current(tRef.current('vramError') || 'Not enough GPU VRAM. Reduce duration, batch size, or switch to a lighter model.', 'error');
          } else {
            showToastRef.current(`${tRef.current('generationFailed')}: ${err}`, 'error');
          }
        }
      } catch (pollError) {
        failures += 1;
        if (failures < JOB_POLL_FAILURES_MAX) {
          console.warn(`Polling error for job ${jobId} (${failures}/${JOB_POLL_FAILURES_MAX}):`, pollError);
        } else {
          console.error(`Polling error for job ${jobId}, given up:`, pollError);
          cleanupJob(jobId, tempId);
          showToastRef.current(tRef.current('jobTrackingLost'), 'error');
        }
      } finally {
        if (timeout) clearTimeout(timeout);
        busy = false;
      }
    }, 2000);

    activeJobsRef.current.set(jobId, { tempId, pollInterval });
    setActiveJobCount(activeJobsRef.current.size);
    // No client-side timeout — backend reports status='failed' if something goes wrong.
    // Long generations (XL SFT 50 steps, batch, covers) can take 15+ minutes legitimately.
  }, [token, cleanupJob, refreshSongsList, watchCover, retryRefreshUntilShown, setSongs, setMobileShowList,
    activeWorkspaceIdRef, refreshWorkspaceSongIdsRef, refreshActiveWorkspaceSongIdsRef]);

  // `jobId`: the job on the server, for a card picked up after a reload (Cancel and Reset send it, not the card's id).
  const buildTempSongFromParams = (params: GenerationParams, tempId: string, createdAt?: string, jobId?: string) => ({
    id: tempId,
    ...(jobId ? { jobId } : {}),
    title: params.title || t('generating'),
    lyrics: '',
    style: params.style || params.songDescription || '',
    coverUrl: getCoverUrl(tempId),
    duration: '--:--',
    createdAt: createdAt ? parseServerDate(createdAt) : new Date(),
    isGenerating: true,
    tags: params.customMode ? ['custom'] : ['simple'],
    isPublic: true,
  });

  // Handlers
  const handleGenerate = async (params: GenerationParams) => {
    if (!isAuthenticated || !token) {
      // CreatePanel pre-allocated a placeholder card + bumped pendingClickCount
      // before calling onGenerate. If we bail here without cleanup, the card
      // sticks around as a ghost (no jobId, never promoted) and the N/10 badge
      // stays inflated by 1 until reload.
      if (params._tempId) {
        setSongs(prev => prev.filter(s => s.id !== params._tempId));
      }
      decrementPendingClicks(1);
      setShowUsernameModal(true);
      return;
    }

    setIsGenerating(true);
    setCurrentView('create');
    setMobileShowList(false);

    // If CreatePanel already created an instant placeholder card via
    // createTempSongForClick (so the user sees something AT click time, not
    // after the 20s LLM pre-flight), reuse that card. Otherwise create one
    // here as before.
    const preCreatedId = params._tempId;
    const tempId = preCreatedId || `temp_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const workspaceId = preCreatedId && tempWorkspaceRef.current.has(preCreatedId)
      ? tempWorkspaceRef.current.get(preCreatedId)
      : activeWorkspaceIdRef.current;
    tempWorkspaceRef.current.delete(tempId);
    if (preCreatedId) {
      // On ne peut PAS lire `songs` (fermeture figee au dernier rendu) pour
      // retrouver la carte que CreatePanel vient de creer juste avant cet
      // appel, dans le meme tick synchrone : React n'a pas encore applique
      // cette mise a jour a la fermeture exterieure au moment ou ce code
      // s'execute (confirme par diagnostic : preCreatedId existe mais
      // songs.find(...) le rate). Le gestionnaire fonctionnel de setSongs,
      // lui, recoit toujours l'etat le plus a jour — on y derive donc la
      // chanson promue, et on appelle setSelectedSong depuis l'interieur.
      setSongs(prev => {
        const next = prev.map(s => s.id === tempId ? {
          ...s,
          title: params.title || s.title,
          style: params.style || s.style,
          tags: params.customMode ? ['custom'] : ['simple'],
          stage: 'stageStartingTrack',
        } : s);
        const promoted = next.find(s => s.id === tempId);
        if (promoted) setSelectedSong(promoted);
        return next;
      });
      setShowRightSidebar(true);
    } else {
      const tempSong: Song = {
        id: tempId,
        workspaceId,
        title: params.title || t('generating'),
        lyrics: '',
        style: params.style,
        coverUrl: getCoverUrl(tempId),
        duration: '--:--',
        createdAt: new Date(),
        isGenerating: true,
        tags: params.customMode ? ['custom'] : ['simple'],
        isPublic: true
      };
      setSongs(prev => [tempSong, ...prev]);
      setSelectedSong(tempSong);
      setShowRightSidebar(true);
    }

    try {
      // Simple mode: LLM generates caption + lyrics + metadata from description
      let enrichedParams = { ...params };
      if (!params.customMode && params.songDescription && token) {
        try {
          // Use the i18n KEY here (SongList does t(song.stage)) so the label
          // tracks language switches mid-generation. Storing the resolved
          // string would freeze the label in the locale active at click time.
          setSongs(prev => prev.map(s => s.id === tempId ? { ...s, stage: 'writingLyricsAndStyle' } : s));
          const sample = await generateApi.createSample({
            query: params.songDescription,
            instrumental: params.instrumental,
            vocalLanguage: params.vocalLanguage,
          }, token);
          if (sample.caption) {
            enrichedParams = enrichFromSample(enrichedParams, sample);
            setSongs(prev => prev.map(s => s.id === tempId ? { ...s, title: String(sample.caption || '').slice(0, 50) || s.title, style: String(sample.caption || '') } : s));
          }
        } catch (err) {
          // create_sample failed — block generation, remove temp song.
          // Release the pending-click slot so the N/10 badge doesn't stick.
          console.error('[Simple] create_sample failed:', err);
          setSongs(prev => prev.filter(s => s.id !== tempId));
          showToast(t('llmUnavailable'), 'error');
          setIsGenerating(false);
          decrementPendingClicks(1);
          return;
        }
      }

      const job = await generateApi.startGeneration(buildGenerationRequest(params, enrichedParams, workspaceId), token);

      // Store jobId on the temp song so cancel button works
      setSongs(prev => prev.map(s => s.id === tempId ? { ...s, jobId: job.jobId } : s));

      beginPollingJob(job.jobId, tempId);
      // Hand off the click counter to the active counter — keeps the UI badge
      // continuous instead of blinking 1→0→1 between pre-flight and polling.
      decrementPendingClicks(1);

    } catch (e) {
      console.error('Generation error:', e);
      setSongs(prev => prev.filter(s => s.id !== tempId));
      // Failure path: release the pending click slot so the badge accurately
      // reflects "nothing in flight" instead of being stuck.
      decrementPendingClicks(1);

      // Only set isGenerating to false if no other jobs are running
      if (activeJobsRef.current.size === 0) {
        setIsGenerating(false);
      }
      if ((e as { code?: string })?.code === 'training_running') {
        showToast(t('trainingRunningBusy'), 'error');
        return;
      }
      if ((e as { code?: string })?.code === 'benchmark_running') {
        showToast(t('benchmarkRunningBusy'), 'error');
        return;
      }
      if ((e as { code?: string })?.code === 'queue_full') {
        showToast(t('queueFull'), 'error');
        return;
      }
      const reason = e instanceof Error ? e.message.trim() : '';
      showToast(reason ? `${t('generationFailed')} ${reason}` : t('generationFailed'), 'error');
    }
  };

  // Resume active jobs on refresh so progress keeps updating
  useEffect(() => {
    if (!isAuthenticated || !token) return;

    const resumeJobs = async () => {
      try {
        const history = await generateApi.getHistory(token);
        const jobs = Array.isArray(history.jobs) ? history.jobs : [];

        const activeStatuses = new Set(['pending', 'queued', 'running']);
        const jobsToResume = jobs.filter((job: any) => activeStatuses.has(job.status));

        if (jobsToResume.length === 0) return;

        setSongs(prev => {
          const existingIds = new Set(prev.map(s => s.id));
          const next = [...prev];

          for (const job of jobsToResume) {
            const jobId = job.id || job.jobId;
            if (!jobId) continue;
            const tempId = `job_${jobId}`;
            if (existingIds.has(tempId)) continue;

            const params = (() => {
              try {
                if (!job.params) return {};
                return typeof job.params === 'string' ? JSON.parse(job.params) : job.params;
              } catch {
                return {};
              }
            })();

            next.unshift(buildTempSongFromParams(params, tempId, job.created_at, jobId));
            existingIds.add(tempId);
          }
          return next;
        });

        for (const job of jobsToResume) {
          const jobId = job.id || job.jobId;
          if (!jobId) continue;
          const tempId = `job_${jobId}`;
          beginPollingJob(jobId, tempId);
        }
      } catch (error) {
        console.error('Failed to resume jobs:', error);
      }
    };

    void resumeJobs();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per sign-in; buildTempSongFromParams is redefined on each render (its t only titles the card)
  }, [isAuthenticated, token, beginPollingJob, setSongs]);

  return {
    isGenerating, activeJobCount, pendingClickCount, handleGenerate, cancelGeneration, resetSingleJob,
    cancelAllGenerations, resetGeneration, waitForJobsToDrain, incrementPendingClicks, decrementPendingClicks,
    registerPreflightAbort, unregisterPreflightAbort, createTempSongForClick, updateTempSongForClick,
    removeTempSongForClick,
  };
}
