import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, Check, Music, Trash2 } from 'lucide-react';
import { Song } from '../types';
import { useI18n } from '../context/I18nContext';
import type { TranslationKey } from '../i18n/translations';
import { addTrackToEditor, applySongTempoToEditor, tempoRatioForSong, editorFileName, editorSignature, getEditorSession, loadEditorSession, getEditorApi, hasUnsavedWork, pauseEditor, exportEditorClip, formatDuration, getEditorRegion, listEditorClipNames, listEditorClips, syncEditorEntries, trimAudioToWav, waitForEditor } from './studioBridge';
import type { EditorClip, EditorEntry } from './studioBridge';
import { StudioInstrumentPanel } from './StudioInstrumentPanel';
import { StudioExportPanel } from './StudioExportPanel';
import { StudioProjectsPanel, StudioProjectsApi } from './StudioProjectsPanel';
import { StudioDock } from './StudioDock';
import type { StudioDockItem } from './StudioDock';
import type { StudioInstrumentRequest } from './StudioInstrumentPanel';
import { TRACK_LABELS } from './TrackPicker';
import { getModelDisplayName } from '../utils/modelNames';
import type { StudioIncoming } from './openInStudio';

export type { StudioInstrumentRequest };

interface StudioWorkspace {
  id: string;
  name: string;
}

interface StudioPageProps {
  songs: Song[];
  /** Named workspaces; the default one ("My Workspace") is virtual and handled here. */
  workspaces?: StudioWorkspace[];
  /** Ids of the songs that belong to a named workspace (the default workspace is what is left over). */
  songsInAnyWorkspace?: Set<string>;
  /** Loads the songs of one named workspace. */
  loadWorkspaceSongs?: (workspaceId: string) => Promise<Song[]>;
  /** Runs Lego on a song and resolves with the audio URL(s) of the new track. */
  onGenerateInstrument?: (req: StudioInstrumentRequest) => Promise<string[]>;
  /** Deletes songs (asks for confirmation itself). */
  onDeleteSongs?: (songs: Song[]) => void;
  /** Uploads an audio file and resolves with the URL the generation can use as a source. */
  uploadAudio?: (file: File) => Promise<string>;
  /** Saves the mix of the editor as a song of the library (file, title, duration in seconds). */
  /** Brings a file to another speed without changing its pitch (ratio = new speed / old speed). */
  onStretch?: (file: File, ratio: number) => Promise<Blob>;
  onExportMix?: (file: File, title: string, duration: number, format?: 'wav' | 'flac' | 'mp3') => Promise<void>;
  /** Projects (the editor's session) stored by the server. */
  projectsApi?: StudioProjectsApi;
  /** False while another page of the application is shown: the Studio stays alive behind it (the editor keeps its work). Default true. */
  active?: boolean;
  /** Audio sent from elsewhere ("Edit the audio", "Open all in the editor"): put on the timeline once the editor is ready. */
  incoming?: StudioIncoming | null;
  /** Called when the incoming audio has been handled, so the request is not replayed. */
  onIncomingDone?: () => void;
}

const STUDIO_PAGE = 100;
const SCOPE_ALL = '__all__';
const SCOPE_DEFAULT = '__default__';

const asText = (v: unknown): string => (Array.isArray(v) ? v.join(' ') : v == null ? '' : String(v));

/** Songs that can be opened in the editor: finished, with an audio file. Newest first. */
export function filterStudioSongs(songs: Song[], query: string): Song[] {
  const q = query.trim().toLowerCase();
  return songs
    .filter((s) => !s.isGenerating && !!s.audioUrl)
    .filter((s) => !q || `${asText(s.title)} ${asText(s.style)} ${asText(s.tags)}`.toLowerCase().includes(q))
    .sort((a, b) => (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0));
}

/** How often the editor is looked at for the automatic backup: a change is stored the second time it is seen unchanged. */
export const AUTOSAVE_MS = 15000;

export const StudioPage: React.FC<StudioPageProps> = ({ songs, workspaces = [], songsInAnyWorkspace, loadWorkspaceSongs, onGenerateInstrument, onDeleteSongs, uploadAudio, onExportMix, onStretch, projectsApi, active = true, incoming, onIncomingDone }) => {
  const { t } = useI18n();
  const tf = useCallback((key: string, fallback: string): string => {
    const value = t(key as TranslationKey);
    return !value || value === key ? fallback : value;
  }, [t]);

  const frameRef = useRef<HTMLIFrameElement | null>(null);

  // What the editor looked like when it was last saved or opened as a project: leaving the page with something else on the timeline
  // asks for a confirmation (closing the tab or reloading would lose it).
  const savedSignatureRef = useRef('');
  // The automatic backup (see projectsApi.draft): what it holds, and what is waiting to be proposed again after a crash.
  const draftApi = projectsApi?.draft;
  const draftSigRef = useRef('');
  const [draft, setDraft] = useState<{ updatedAt: string } | null>(null);
  const [autosavedAt, setAutosavedAt] = useState<string | null>(null);
  const draftRef = useRef(draft); draftRef.current = draft;
  const markSaved = useCallback(() => {
    savedSignatureRef.current = editorSignature(frameRef.current);
    // everything is in a project now: the backup is of no use any more
    if (draftApi && draftSigRef.current !== '') { draftSigRef.current = ''; setAutosavedAt(null); draftApi.remove().catch(() => {}); }
  }, [draftApi]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!hasUnsavedWork(frameRef.current, savedSignatureRef.current)) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // A backup left by a previous session (the page was closed or crashed with work on the timeline): offered once the editor is ready and empty.
  useEffect(() => {
    if (!draftApi) return undefined;
    let cancelled = false;
    void (async () => {
      const api = await waitForEditor(frameRef.current);
      if (!api || cancelled) return;
      const found = await draftApi.get().catch(() => null);
      if (!cancelled && found && editorSignature(frameRef.current) === '') setDraft({ updatedAt: found.updatedAt });
    })();
    return () => { cancelled = true; };
  }, [draftApi]);

  // The automatic backup: every few seconds, when the work has changed and has stopped changing (so not in the middle of a drag), it is
  // stored as the user's backup. Not while a backup is waiting to be restored or ignored (it would be overwritten), nor when the same
  // work was just saved as a project.
  useEffect(() => {
    if (!draftApi) return undefined;
    let seen = '';
    let saving = false;
    let alive = true;
    const tick = async () => {
      if (saving || draftRef.current) return;
      const frame = frameRef.current;
      const sig = editorSignature(frame);
      if (sig === '') {
        seen = '';
        if (draftSigRef.current !== '') { draftSigRef.current = ''; setAutosavedAt(null); draftApi.remove().catch(() => {}); } // emptied on purpose
        return;
      }
      if (sig === draftSigRef.current || sig === savedSignatureRef.current) { seen = sig; return; }
      if (sig !== seen) { seen = sig; return; } // still changing: wait for the next round
      const file = getEditorSession(frame);
      if (!file) return;
      saving = true;
      try {
        await draftApi.save(file);
        if (!alive) return;
        draftSigRef.current = sig;
        setAutosavedAt(new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
      } catch (e) {
        console.error('[Studio] automatic backup failed', e);
      } finally {
        saving = false;
      }
    };
    const timer = setInterval(() => { void tick(); }, AUTOSAVE_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [draftApi]);

  const restoreDraft = useCallback(async () => {
    if (!draftApi) return;
    try {
      if (editorSignature(frameRef.current) !== '' && !window.confirm(tf('studioDraftReplace', 'Restoring the backup replaces what is in the editor. Continue?'))) return;
      const data = await draftApi.load();
      if (!loadEditorSession(frameRef.current, data, tf('studioDraftName', 'Backup'))) throw new Error('the editor refused the backup');
      draftSigRef.current = editorSignature(frameRef.current); // the editor and the backup hold the same work
      setDraft(null);
    } catch (e) {
      console.error('[Studio] could not restore the backup', e);
      setError(tf('studioDraftError', 'The backup could not be restored.'));
    }
  }, [draftApi, tf]);

  const dropDraft = useCallback(async () => {
    setDraft(null);
    try { await draftApi?.remove(); } catch { /* it will be offered again, nothing is lost */ }
  }, [draftApi]);

  // Another page is shown: stop the sound. Back on the Studio: let the editor measure itself again (it was hidden, with no size).
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) pauseEditor(frameRef.current);
    if (!wasActive.current && active) {
      const timer = setTimeout(() => { try { getEditorApi(frameRef.current)?.fireEvent('RequestResize'); } catch { /* not ready */ } }, 50);
      wasActive.current = active;
      return () => clearTimeout(timer);
    }
    wasActive.current = active;
    return undefined;
  }, [active]);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<string>(SCOPE_ALL);
  const [workspaceSongs, setWorkspaceSongs] = useState<Song[] | null>(null);
  const [entries, setEntries] = useState<(EditorEntry & { songId: string })[]>([]);
  const [loaded, setLoaded] = useState<Song[]>([]);
  const [editorClips, setEditorClips] = useState<EditorClip[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // "Match the tempo of the project": a song of another tempo is stretched to the project's before it becomes a track.
  const [alignTempo, setAlignTempo] = useState<boolean>(() => { try { return localStorage.getItem('studio.alignTempo') !== '0'; } catch { return true; } });
  const alignRef = useRef(alignTempo);
  alignRef.current = alignTempo;
  const pickAlign = (v: boolean) => { setAlignTempo(v); try { localStorage.setItem('studio.alignTempo', v ? '1' : '0'); } catch { /* storage unavailable */ } };
  const onStretchRef = useRef(onStretch);
  onStretchRef.current = onStretch;
  /** The file, brought to the tempo of the project when that applies; the file as it is when the stretch fails. */
  const alignedFile = async (file: File, song: { title?: string; bpm?: number | null }): Promise<File> => {
    const stretch = onStretchRef.current;
    if (!stretch || !alignRef.current) return file;
    const ratio = tempoRatioForSong(frameRef.current, song);
    if (!ratio) return file;
    try {
      const project = Math.round(Number(getEditorApi(frameRef.current)?.multitrack?.GetBeat?.().bpm));
      const out = await stretch(file, ratio);
      setNotice(`${tfRef.current('studioAlignDone', 'Stretched to the tempo of the project:')} ${Math.round(Number(song.bpm))} → ${project} BPM`);
      return new File([out], editorFileName(`${song.title ?? file.name} (${project} BPM)`, '.wav'), { type: 'audio/wav' });
    } catch (e) {
      console.warn('[Studio] could not match the tempo, the song is added as it is', e);
      setNotice(tfRef.current('studioAlignFailed', 'Could not match the tempo; the song was added as it is.'));
      return file;
    }
  };

  useEffect(() => {
    if (scope === SCOPE_ALL || scope === SCOPE_DEFAULT || !loadWorkspaceSongs) {
      setWorkspaceSongs(null);
      return;
    }
    let cancelled = false;
    setWorkspaceSongs(null);
    loadWorkspaceSongs(scope)
      .then((res) => { if (!cancelled) setWorkspaceSongs(res); })
      .catch((e) => { console.error('[Studio] could not load the workspace songs', e); if (!cancelled) setWorkspaceSongs([]); });
    return () => { cancelled = true; };
  }, [scope, loadWorkspaceSongs]);

  // A workspace's songs are a copy fetched when it is picked: songs deleted since (they leave `songs`) must leave it too,
  // or they stay on screen until the page is reloaded.
  const seenIds = useRef<Set<string>>(new Set());
  const [goneIds, setGoneIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const now = new Set(songs.map((x) => x.id));
    const gone = Array.from(seenIds.current).filter((id) => !now.has(id));
    seenIds.current = now;
    if (gone.length > 0) setGoneIds((prev) => new Set([...Array.from(prev), ...gone]));
  }, [songs]);

  const scoped = useMemo(() => {
    if (scope === SCOPE_ALL) return songs;
    if (scope === SCOPE_DEFAULT) return songs.filter((s) => !songsInAnyWorkspace?.has(s.id));
    return (workspaceSongs ?? []).filter((s) => !goneIds.has(s.id));
  }, [scope, songs, songsInAnyWorkspace, workspaceSongs, goneIds]);

  const matches = useMemo(() => filterStudioSongs(scoped, query), [scoped, query]);
  // The list is newest first: a cap with no way past it hid the older songs (made with earlier models).
  const [shown, setShown] = useState(STUDIO_PAGE);
  useEffect(() => { setShown(STUDIO_PAGE); }, [scope, query]);
  const list = useMemo(() => matches.slice(0, shown), [matches, shown]);

  // Songs that are gone (deleted) leave the selection.
  useEffect(() => {
    setPicked((prev) => {
      if (prev.size === 0) return prev;
      const ids = new Set(songs.map((x) => x.id));
      const next = new Set(Array.from(prev).filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [songs]);

  const togglePicked = (id: string) =>
    setPicked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()); };
  const deletePicked = () => {
    const chosen = songs.filter((x) => picked.has(x.id));
    if (chosen.length > 0) onDeleteSongs?.(chosen);
  };

  // Keep the green marks in step with what is really on the editor's timeline.
  useEffect(() => {
    const timer = setInterval(() => {
      const clips = listEditorClips(frameRef.current);
      if (clips) setEditorClips((prev) => (JSON.stringify(prev) === JSON.stringify(clips) ? prev : clips));
      const names = listEditorClipNames(frameRef.current);
      if (!names) return;
      setEntries((prev) => {
        if (prev.length === 0) return prev;
        const next = syncEditorEntries(prev, names, Date.now()) as (EditorEntry & { songId: string })[];
        const same = next.length === prev.length && next.every((e, i) => e === prev[i]);
        return same ? prev : next;
      });
    }, 800);
    return () => clearInterval(timer);
  }, []);

  // The songs added from the list, plus any other clip on the timeline (a file loaded with File > Load from computer, a stem...).
  const sources = useMemo(() => {
    const fromList = loaded.filter((l) => entries.some((e) => e.songId === l.id));
    const known = new Set(entries.map((e) => e.name));
    const others = editorClips
      .filter((c) => !known.has(c.name))
      .map((c): Song => ({
        id: `clip:${c.id}`, title: c.name.replace(/\.[a-z0-9]{2,5}$/i, ''), lyrics: '', style: '', coverUrl: '',
        duration: formatDuration(c.duration), createdAt: new Date(), tags: [], audioUrl: '',
        ...({ clipId: c.id } as object),
      }));
    return [...fromList, ...others];
  }, [loaded, entries, editorClips]);

  // The clip selected in the editor is the one the panel works on (the yellow border), whatever was picked before.
  const preferredSourceId = useMemo(() => {
    const sel = editorClips.find((c) => c.selected);
    if (!sel) return undefined;
    const entry = entries.find((e) => e.name === sel.name);
    return entry ? entry.songId : `clip:${sel.id}`;
  }, [editorClips, entries]);

  // A clip that is not a song of the library is sent to the server first, as the source of the generation.
  const generateInstrument = useCallback(async (req: StudioInstrumentRequest): Promise<string[]> => {
    if (!onGenerateInstrument) return [];
    const clipId = (req.song as Song & { clipId?: string }).clipId;
    if (!clipId) return onGenerateInstrument(req);
    if (!uploadAudio) throw new Error('upload not available');
    const file = exportEditorClip(frameRef.current, clipId, `${req.song.title}.wav`);
    if (!file) throw new Error('clip not found in the editor');
    req.onProgress?.(undefined, 'upload');
    const url = await uploadAudio(file);
    return onGenerateInstrument({ ...req, song: { ...req.song, audioUrl: url } });
  }, [onGenerateInstrument, uploadAudio]);

  // A generated track goes on the timeline like any file; its mark is not tied to a song of the list.
  const addGenerated = useCallback(async (song: Song, trackName: string, urls: string[], region?: { start: number; end: number }) => {
    const name = tf(TRACK_LABELS[trackName as keyof typeof TRACK_LABELS]?.[0] ?? '', trackName);
    const api = await waitForEditor(frameRef.current);
    for (const url of urls) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let blob = await res.blob();
      let fileName = editorFileName(`${song.title} - ${name}`, url);
      if (region) {
        // The engine hands back the whole length: keep only the part that was asked for, and place it where it belongs.
        blob = await trimAudioToWav(blob, region.start, region.end);
        fileName = editorFileName(`${song.title} - ${name} (${Math.round(region.start)}-${Math.round(region.end)} s)`, '.wav');
      }
      const file = new File([blob], fileName, { type: blob.type });
      if (!api || !addTrackToEditor(frameRef.current, file, region?.start ?? 0, name)) throw new Error('editor not ready');
      await new Promise((r) => setTimeout(r, 600));
    }
  }, [tf]);

  const addSong = useCallback(async (song: Song) => {
    if (!song.audioUrl || busyId) return;
    setError(null);
    setNotice(null);
    setBusyId(song.id);
    try {
      const res = await fetch(song.audioUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      let file = new File([blob], editorFileName(song.title, song.audioUrl), { type: blob.type });
      const api = await waitForEditor(frameRef.current);
      if (api) { applySongTempoToEditor(frameRef.current, song); file = await alignedFile(file, song); }
      if (!api || !addTrackToEditor(frameRef.current, file)) throw new Error('editor not ready');
      setEntries((prev) => [...prev, { id: `${song.id}:${Date.now()}`, songId: song.id, name: file.name, addedAt: Date.now(), seen: false }]);
      setLoaded((prev) => (prev.some((x) => x.id === song.id) ? prev : [...prev, song]));
    } catch (e) {
      console.error('[Studio] could not add the song to the editor', e);
      setError(tf('studioLoadError', 'Could not load this song into the editor.'));
    } finally {
      setBusyId(null);
    }
  }, [busyId, tf]);

  // Audio sent from another page: one track each, in order (the editor takes one file at a time). The request is replayed
  // neither on a re-render (handled id) nor cut short by one (callbacks go through refs); only leaving the tab stops it.
  const handledIncoming = useRef<number | null>(null);
  const incomingDoneRef = useRef(onIncomingDone);
  incomingDoneRef.current = onIncomingDone;
  const tfRef = useRef(tf);
  tfRef.current = tf;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!incoming || handledIncoming.current === incoming.id) return;
    handledIncoming.current = incoming.id;
    void (async () => {
      setError(null);
      try {
        const api = await waitForEditor(frameRef.current);
        if (!api) throw new Error('editor not ready');
        for (const item of incoming.items) {
          if (!alive.current) return;
          const res = await fetch(item.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          let file = new File([blob], editorFileName(item.name, item.url), { type: blob.type });
          if (item.song) { applySongTempoToEditor(frameRef.current, item.song); file = await alignedFile(file, item.song); }
          if (!addTrackToEditor(frameRef.current, file, 0, item.track)) throw new Error('editor not ready');
          if (item.song) {
            const song = item.song;
            setEntries((prev) => [...prev, { id: `${song.id}:${Date.now()}`, songId: song.id, name: file.name, addedAt: Date.now(), seen: false }]);
            setLoaded((prev) => (prev.some((x) => x.id === song.id) ? prev : [...prev, song]));
          }
          await new Promise((r) => setTimeout(r, 600));
        }
      } catch (e) {
        console.error('[Studio] could not open the audio in the editor', e);
        if (alive.current) setError(tfRef.current('studioLoadError', 'Could not load this song into the editor.'));
      } finally {
        incomingDoneRef.current?.();
      }
    })();
  }, [incoming]);

  // The blocks under the song list, as tabs (see StudioDock). Each reports a running job so the tab can show it while folded.
  const [projectsBusy, setProjectsBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [instrumentBusy, setInstrumentBusy] = useState(false);
  const [projectName, setProjectName] = useState<string | null>(null);
  const dockItems: StudioDockItem[] = [];
  if (projectsApi) {
    dockItems.push({
      id: 'projects', label: tf('studioProjectsTitle', 'Projects'), detail: projectName, busy: projectsBusy,
      content: <StudioProjectsPanel tf={tf} api={projectsApi} getFrame={() => frameRef.current} onBusyChange={setProjectsBusy} onCurrentChange={setProjectName} onSynced={markSaved} autosavedAt={autosavedAt} />,
    });
  }
  if (onExportMix) {
    dockItems.push({
      id: 'export', label: tf('studioTabExport', 'Export'), busy: exportBusy,
      content: <StudioExportPanel tf={tf} onExport={onExportMix} getFrame={() => frameRef.current} getRegion={() => getEditorRegion(frameRef.current)} onBusyChange={setExportBusy} />,
    });
  }
  if (onGenerateInstrument) {
    dockItems.push({
      id: 'instrument', label: tf('studioTabInstrument', 'Instrument'), busy: instrumentBusy,
      content: <StudioInstrumentPanel sources={sources} tf={tf} onGenerate={generateInstrument} onResult={addGenerated} getEditorRegion={() => getEditorRegion(frameRef.current)} preferredSourceId={preferredSourceId} onBusyChange={setInstrumentBusy} />,
    });
  }

  return (
    <div className="flex flex-col md:flex-row h-full min-h-0 w-full bg-white dark:bg-suno-panel">
      <aside className="md:w-80 md:flex-shrink-0 max-h-72 md:max-h-none flex flex-col border-b md:border-b-0 md:border-r border-zinc-200 dark:border-white/5 min-h-0">
        <div className="p-3 border-b border-zinc-200 dark:border-white/5">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tf('studioSearchPlaceholder', 'Search your songs…')}
              className="w-full pl-8 pr-3 py-2 text-sm rounded-lg bg-zinc-100 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-white placeholder-zinc-400 focus:outline-none focus:border-pink-500"
            />
          </div>
          {(workspaces.length > 0 || loadWorkspaceSongs) && (
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="mt-2 w-full px-2 py-1.5 text-xs rounded-lg bg-zinc-100 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-zinc-900 dark:text-white focus:outline-none focus:border-pink-500"
            >
              <option value={SCOPE_ALL}>{tf('studioAllSongs', 'All my songs')}</option>
              <option value={SCOPE_DEFAULT}>{tf('myWorkspace', 'My Workspace')}</option>
              {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          )}
          <p className="mt-2 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
            {tf('studioHint', 'Pick a song to open it in the editor, then pick others to stack them as tracks.')}
          </p>
          {onStretch && (
            <label className="mt-2 flex items-start gap-2 text-[11px] leading-snug text-zinc-600 dark:text-zinc-300" title={tf('studioAlignHelp', 'A song whose tempo differs from the project is sped up or slowed down (pitch unchanged) when added. Needs the tempo of both; stays within half and double speed.')}>
              <input type="checkbox" className="mt-0.5" checked={alignTempo} onChange={(e) => pickAlign(e.target.checked)} data-testid="studio-align-tempo" />
              {tf('studioAlign', 'Match the tempo of the project')}
            </label>
          )}
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className="text-[10px] text-zinc-400 tabular-nums">{matches.length} {tf('studioSongCount', 'songs')}</p>
            {onDeleteSongs && (
              <button type="button" onClick={() => (selecting ? stopSelecting() : setSelecting(true))} className="text-[11px] text-pink-500 hover:underline">
                {selecting ? tf('studioSelectDone', 'Done') : tf('studioSelect', 'Select')}
              </button>
            )}
          </div>
          {selecting && (
            <div className="mt-1.5 flex items-center gap-2">
              <button type="button" onClick={() => setPicked(new Set(list.map((x) => x.id)))} className="text-[11px] text-zinc-600 dark:text-zinc-300 hover:underline">
                {tf('studioSelectAll', 'Select all shown')}
              </button>
              <button
                type="button"
                onClick={deletePicked}
                disabled={picked.size === 0}
                className="ml-auto flex items-center gap-1 px-2 py-1 text-[11px] rounded-lg bg-red-500 text-white hover:bg-red-600 disabled:opacity-40"
              >
                <Trash2 size={12} /> {tf('studioDeleteSelected', 'Delete')} ({picked.size})
              </button>
            </div>
          )}
          {error && <p className="mt-2 text-[11px] text-red-500">{error}</p>}
          {notice && <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400" data-testid="studio-align-notice">{notice}</p>}
        </div>

        <ul className="flex-1 overflow-y-auto min-h-0 divide-y divide-zinc-100 dark:divide-white/5">
          {list.length === 0 && (
            <li className="p-4 text-sm text-zinc-500 text-center">{tf('studioEmpty', 'No song found')}</li>
          )}
          {list.map((song) => {
            const added = entries.some((e) => e.songId === song.id);
            const busy = busyId === song.id;
            return (
              <li key={song.id}>
                <button
                  type="button"
                  onClick={() => (selecting ? togglePicked(song.id) : addSong(song))}
                  disabled={!selecting && !!busyId}
                  title={tf('studioAddTrack', 'Add to the editor as a new track')}
                  className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-white/5 disabled:opacity-60 disabled:cursor-wait"
                >
                  {selecting && (
                    <input type="checkbox" readOnly checked={picked.has(song.id)} className="flex-shrink-0 accent-pink-500 pointer-events-none" aria-label={song.title} />
                  )}
                  {song.coverUrl ? (
                    <img src={song.coverUrl} alt="" className="w-10 h-10 rounded object-cover flex-shrink-0 bg-zinc-200 dark:bg-white/10" />
                  ) : (
                    <span className="w-10 h-10 rounded flex items-center justify-center flex-shrink-0 bg-zinc-200 dark:bg-white/10 text-zinc-400"><Music size={16} /></span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-zinc-900 dark:text-white truncate">{song.title}</span>
                    <span className="block text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{song.ditModel ? `${getModelDisplayName(song.ditModel)} · ` : ''}{song.style}</span>
                  </span>
                  <span className="text-[10px] text-zinc-400 tabular-nums flex-shrink-0">{song.duration}</span>
                  {selecting ? null : busy ? (
                    <span className="w-4 h-4 border-2 border-pink-500 border-t-transparent rounded-full animate-spin flex-shrink-0" />
                  ) : added ? (
                    <Check size={16} className="text-emerald-500 flex-shrink-0" aria-label={tf('studioInEditor', 'In the editor')} />
                  ) : (
                    <Plus size={16} className="text-zinc-400 flex-shrink-0" />
                  )}
                </button>
              </li>
            );
          })}
          {matches.length > list.length && (
            <li className="p-2">
              <button
                type="button"
                onClick={() => setShown((n) => n + STUDIO_PAGE)}
                className="w-full py-2 text-xs rounded-lg border border-zinc-200 dark:border-white/10 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/5"
              >
                {tf('studioShowMore', 'Show more')} ({matches.length - list.length})
              </button>
            </li>
          )}
        </ul>
        {draft && (
          <div className="flex-shrink-0 p-3 border-t border-pink-500/40 bg-pink-500/5" data-testid="studio-draft-banner">
            <p className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-100">{tf('studioDraftTitle', 'Unsaved work found')}</p>
            <p className="mt-1 text-[11px] text-zinc-600 dark:text-zinc-300">
              {tf('studioDraftText', 'An automatic backup of the editor was made on')} {new Date(draft.updatedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}.
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={restoreDraft} data-testid="studio-draft-restore" className="flex-1 py-1.5 text-xs font-semibold rounded-lg bg-pink-500 hover:bg-pink-600 text-white">{tf('studioDraftRestore', 'Restore')}</button>
              <button type="button" onClick={dropDraft} data-testid="studio-draft-ignore" className="flex-1 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-white/15 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/10">{tf('studioDraftIgnore', 'Discard')}</button>
            </div>
          </div>
        )}
        <StudioDock items={dockItems} />
      </aside>

      <section className="flex-1 min-w-0 min-h-[420px] md:min-h-0">
        <iframe
          ref={frameRef}
          src="/editor/?multitrack=1"
          title={t('studioEditorFrame')}
          className="w-full h-full border-0 bg-black"
        />
      </section>
    </div>
  );
};
