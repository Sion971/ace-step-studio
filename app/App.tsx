import { totalGenerationSlots } from './services/jobCount';
import React, { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
// Pages not shown at start load when first opened (components/lazyPages.ts).
import { LibraryView, UserProfile, PlaylistDetail, SongProfile, SearchPage, TrainingPanel, ToolsPanel, NewsPage, StudioPage } from './components/lazyPages';

// Vue affichée au lancement, quand aucune route n'est demandée.
// `true` : le profil de l'utilisateur. `false` : le panneau Créer.
const OPEN_ON_PROFILE = true;
import { Sidebar } from './components/Sidebar';
import { CreatePanel } from './components/CreatePanel';
import type { AudioModeId } from './components/audioModes';
import { SongList } from './components/SongList';
import { RightSidebar } from './components/RightSidebar';
import { useAudioPlayer } from './components/useAudioPlayer';
import { useGenerationJobs } from './components/useGenerationJobs';
import { Player } from './components/Player';
import { CreatePlaylistModal, AddToPlaylistModal } from './components/PlaylistModals';
import { VideoGeneratorModal } from './components/VideoGeneratorModal';
import { CoverRegenModal } from './components/CoverRegenModal';
import { UsernameModal } from './components/UsernameModal';
import { SettingsModal } from './components/SettingsModal';
import { Song, GenerationParams, View, Playlist } from './types';
// Resizable panel hook
function useResizablePanel(key: string, defaultWidth: number, min: number, max: number, direction: 'left' | 'right' = 'left') {
  const [width, setWidth] = React.useState(() => {
    const saved = localStorage.getItem(`panel-${key}`);
    return saved ? Number(saved) : defaultWidth;
  });

  const onMouseDown = React.useCallback((e: React.MouseEvent) => {
    const startX = e.clientX;
    const startW = width;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX;
      const newW = Math.min(max, Math.max(min, startW + (direction === 'left' ? delta : -delta)));
      setWidth(newW);
    };
    const onMouseUp = (ev: MouseEvent) => {
      const delta = ev.clientX - startX;
      const finalW = Math.min(max, Math.max(min, startW + (direction === 'left' ? delta : -delta)));
      localStorage.setItem(`panel-${key}`, String(finalW));
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [width, key, min, max, direction]);

  const handle = (
    <div
      onMouseDown={onMouseDown}
      className="hidden md:flex w-2.5 flex-shrink-0 items-center justify-center cursor-col-resize group z-20 relative rounded-full bg-transparent hover:bg-pink-500/20 transition-colors"
    >
      <div className="w-[3px] h-10 rounded-full bg-zinc-400/30 dark:bg-zinc-600/50 group-hover:bg-pink-500 transition-colors" />
    </div>
  );

  return { width, handle };
}
import { generateApi, songsApi, playlistsApi, settingsApi, studioProjectsApi, getCoverUrl } from './services/api';
import { toSong } from './services/songMapper';
import { useAuth } from './context/AuthContext';
import { useResponsive } from './context/ResponsiveContext';
import { I18nProvider, useI18n } from './context/I18nContext';
import { SetupScreen } from './components/SetupScreen';
import { List, GraduationCap } from 'lucide-react';
import { Toast, ToastType } from './components/Toast';
import type { StudioInstrumentRequest } from './components/StudioPage';
import { durationToSeconds } from './components/studioBridge';
import { STUDIO_OPEN_EVENT } from './components/openInStudio';
import type { StudioIncoming, StudioIncomingItem } from './components/openInStudio';
import { ConfirmDialog } from './components/ConfirmDialog';


import { parseServerDate } from './utils/serverDate';
import { withFreshCover } from './utils/freshCover';
import { coverMetaFromSong, coverSongFromImport, type CoverMeta } from './components/coverPrefill';
import type { UploadTrackLike } from './services/uploadSong';
import { sortByName } from './utils/sortByName';
import type { AudioAnalysis } from './services/audioAnalysis';
function AppContent() {
  // i18n
  const { t } = useI18n();

  // Responsive
  const { isMobile, isDesktop } = useResponsive();

  // Auth
  const { user, token, isAuthenticated, isLoading: authLoading, setupUser, logout } = useAuth();
  const leftPanel = useResizablePanel('create', 420, 320, 600);
  const rightPanel = useResizablePanel('details', 400, 320, 600, 'right');
  const [showUsernameModal, setShowUsernameModal] = useState(false);

  // Theme State
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const stored = localStorage.getItem('theme');
    if (stored === 'dark' || stored === 'light') return stored;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  // Navigation State - default to create view
  const [currentView, setCurrentView] = useState<View>('create');
  // The Studio, once opened, stays alive behind the other pages: its editor lives in a frame, and leaving the page would empty it.
  const [studioOpened, setStudioOpened] = useState(false);
  useEffect(() => { if (currentView === 'studio') setStudioOpened(true); }, [currentView]);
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

  // Content State
  const [songs, setSongs] = useState<Song[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  // Separation par type (voir migration_playlists_kind.sql) : `kind` absent
  // = ligne anterieure a la migration, toujours traitee comme 'playlist',
  // jamais comme 'workspace' par defaut. Recalcule a chaque rendu — les
  // tableaux sont petits (playlists d'un seul utilisateur), pas besoin de
  // useMemo ici. Both lists are in alphabetical order (the library, the Studio's workspace picker, the "add to"
  // windows), not in the order they were created.
  const regularPlaylists = sortByName(playlists.filter(p => p.kind !== 'workspace'));
  const workspaces = sortByName(playlists.filter(p => p.kind === 'workspace'));
  const [likedSongIds, setLikedSongIds] = useState<Set<string>>(new Set());
  const [referenceTracks, setReferenceTracks] = useState<ReferenceTrack[]>([]);
  // The imports as cover sources: the Create panel finds one by its audio and takes its analysed lyrics.
  const importedSongsForCover = useMemo(() => referenceTracks.map(t => coverSongFromImport(t)), [referenceTracks]);

  // Selection State
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);


  // UI State
  const [showRightSidebar, setShowRightSidebar] = useState(false);
  // Espace de travail actif dans l'onglet Creer (voir handleSelectWorkspace).
  // null = aucun filtre, la liste affiche tout comme avant.
  const [activeWorkspaceFilter, setActiveWorkspaceFilter] = useState<Playlist | null>(null);
  // The workspace open right now, and the one each card being made was asked from (a song goes into the workspace that
  // was open at the click, even if another one is open when it is done).
  const activeWorkspaceIdRef = useRef<string | undefined>(undefined);
  activeWorkspaceIdRef.current = activeWorkspaceFilter?.id;
  // Set below, where these refreshers are defined (the job polling is defined before them).
  const refreshWorkspaceSongIdsRef = useRef<(() => Promise<void>) | null>(null);
  const refreshActiveWorkspaceSongIdsRef = useRef<((id: string) => Promise<void>) | null>(null);
  // Identifiants reellement charges pour cet espace — separes de
  // activeWorkspaceFilter car GET /playlists (liste) ne renvoie qu'un
  // COUNT, jamais les chansons elles-memes (verifie dans playlists.ts
  // cote serveur). Il faut un appel a GET /playlists/:id au moment du
  // clic pour obtenir la vraie liste, d'ou cet etat asynchrone distinct.
  const [activeWorkspaceSongIds, setActiveWorkspaceSongIds] = useState<Set<string> | null>(null);
  // Union des chansons appartenant a N'IMPORTE QUEL espace de travail —
  // permet a la vue par defaut ("Mon espace de travail", virtuel, aucune
  // ligne en base — voir session du 25/08/2026) d'exclure tout ce qui est
  // deja range dans un espace nomme. Rafraichie au chargement et apres
  // chaque ajout/suppression d'une chanson dans un espace.
  const [songsInAnyWorkspace, setSongsInAnyWorkspace] = useState<Set<string>>(new Set());

  const refreshWorkspaceSongIds = useCallback(async () => {
    if (!token) return;
    try {
      const res = await playlistsApi.getWorkspaceSongIds(token);
      setSongsInAnyWorkspace(new Set(res.songIds));
    } catch (e) {
      console.error('Failed to refresh workspace song ids:', e);
    }
  }, [token]);

  refreshWorkspaceSongIdsRef.current = refreshWorkspaceSongIds;
  useEffect(() => {
    refreshWorkspaceSongIds();
  }, [refreshWorkspaceSongIds]);
  // Sur quel onglet LibraryView doit s'ouvrir au prochain rendu — permet a
  // App.tsx de "viser" un onglet precis avant de naviguer vers 'library'
  // (ex: revenir sur "Espaces de travail" plutot que retomber sur "Tous").
  // LibraryView est demonte/remonte a chaque changement de currentView (le
  // switch/case ne fait pas que masquer/afficher), donc initialiser son
  // useState local depuis cette prop fonctionne de facon fiable.
  const [libraryInitialTab, setLibraryInitialTab] = useState<'all' | 'workspaces' | 'playlists' | 'liked' | 'uploads'>('all');
  const [showLeftSidebar, setShowLeftSidebar] = useState(true);
  const [pendingAudioSelection, setPendingAudioSelection] = useState<{ target: 'reference' | 'source'; url: string; title?: string; mode?: AudioModeId; meta?: CoverMeta } | null>(null);

  // Mobile UI Toggle
  const [mobileShowList, setMobileShowList] = useState(false);

  // Modals
  const [isCreatePlaylistModalOpen, setIsCreatePlaylistModalOpen] = useState(false);
  // Quel type creer au prochain passage dans createPlaylist() — le MEME
  // modal sert aux deux flux (playlist classique / espace de travail),
  // seul ce marqueur change selon le bouton qui a ouvert le modal.
  const [creatingPlaylistKind, setCreatingPlaylistKind] = useState<'playlist' | 'workspace'>('playlist');
  // Quelle liste montrer dans AddToPlaylistModal — reutilise le MEME modal
  // pour les deux, distingue seulement le contenu affiche et le type cree
  // si l'utilisateur clique "creer une nouvelle" depuis l'interieur.
  const [addingToKind, setAddingToKind] = useState<'playlist' | 'workspace'>('playlist');
  const [isAddToPlaylistModalOpen, setIsAddToPlaylistModalOpen] = useState(false);
  const [songToAddToPlaylist, setSongToAddToPlaylist] = useState<Song | null>(null);

  // Video Modal
  const [isVideoModalOpen, setIsVideoModalOpen] = useState(false);
  const [songForVideo, setSongForVideo] = useState<Song | null>(null);

  // Cover regen modal — manual AI / upload entry from SongList row
  // and RightSidebar. Updates songs.cover_url via /api/songs/:id/regen-cover.
  const [songForCoverRegen, setSongForCoverRegen] = useState<Song | null>(null);

  // Settings Modal
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  // Profile View
  const [viewingUsername, setViewingUsername] = useState<string | null>(null);

  // Song View
  const [viewingSongId, setViewingSongId] = useState<string | null>(null);

  // Playlist View
  const [viewingPlaylistId, setViewingPlaylistId] = useState<string | null>(null);

  // Reuse State
  const [reuseData, setReuseData] = useState<{ song: Song, timestamp: number } | null>(null);

  const selectedSongRef = useRef<Song | null>(null);

  // Mobile Details Modal State
  const [showMobileDetails, setShowMobileDetails] = useState(false);

  // Toast State
  const [toast, setToast] = useState<{ message: string; type: ToastType; isVisible: boolean }>({
    message: '',
    type: 'success',
    isVisible: false,
  });

  // Confirm Dialog State
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  interface ReferenceTrack {
    id: string;
    filename: string;
    storage_key: string;
    duration: number | null;
    file_size_bytes: number | null;
    tags: string[] | null;
    created_at: string;
    audio_url: string;
    cover_url?: string | null;
    analysis?: AudioAnalysis | null;
  }

  const showToast = (message: string, type: ToastType = 'success') => {
    setToast({ message, type, isVisible: true });
  };

  const closeToast = () => {
    setToast(prev => ({ ...prev, isVisible: false }));
  };

  // The player (components/useAudioPlayer.ts).
  const {
    currentSong, setCurrentSong, isPlaying, setIsPlaying, currentTime, duration, volume, setVolume, playbackRate,
    setPlaybackRate, isShuffle, setIsShuffle, repeatMode, setRepeatMode, playQueue, setPlayQueue, queueIndex,
    playSong, togglePlay, playFirst, playNext, playPrevious, handleSeek, audioRef,
  } = useAudioPlayer({ songs, setSongs, selectedSong, setSelectedSong, setShowRightSidebar, token, showToast, t });

  // Show username modal if not authenticated and not loading
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      setShowUsernameModal(true);
    }
  }, [authLoading, isAuthenticated]);

  // Load Playlists
  useEffect(() => {
    if (token) {
      playlistsApi.getMyPlaylists(token)
        .then(res => setPlaylists(res.playlists))
        .catch(err => console.error('Failed to load playlists', err));
    } else {
      setPlaylists([]);
    }
  }, [token]);

  // Keep selectedSongRef in sync for use in callbacks without stale closures
  useEffect(() => { selectedSongRef.current = selectedSong; }, [selectedSong]);


  const handleShowDetails = (song: Song) => {
    setSelectedSong(song);
    setShowMobileDetails(true);
  };

  // Reuse Handler
  const handleReuse = (song: Song) => {
    setReuseData({ song, timestamp: Date.now() });
    setCurrentView('create');
    setMobileShowList(false);
  };

  // Song Update Handler
  const handleSongUpdate = (updatedSong: Song) => {
    setSongs(prev => prev.map(s => s.id === updatedSong.id ? updatedSong : s));
    if (currentSong?.id === updatedSong.id) {
      setCurrentSong(updatedSong);
    }
    if (selectedSong?.id === updatedSong.id) {
      setSelectedSong(updatedSong);
    }
    // The Video Studio keeps the song it was opened with: a new title must reach it too.
    setSongForVideo(prev => prev?.id === updatedSong.id ? { ...prev, ...updatedSong } : prev);
  };

  // Navigate to Profile Handler
  const handleNavigateToProfile = (username: string) => {
    setViewingUsername(username);
    setCurrentView('profile');
    window.history.pushState({}, '', `/@${username}`);
  };

  // Back from Profile Handler
  const handleBackFromProfile = () => {
    setViewingUsername(null);
    setCurrentView('create');
    window.history.pushState({}, '', '/');
  };

  // Navigate to Song Handler
  const handleNavigateToSong = (songId: string) => {
    setViewingSongId(songId);
    setCurrentView('song');
    window.history.pushState({}, '', `/song/${songId}`);
  };

  // Back from Song Handler
  const handleBackFromSong = () => {
    setViewingSongId(null);
    setCurrentView('create');
    window.history.pushState({}, '', '/');
  };

  // Theme Effect
  useEffect(() => {
    localStorage.setItem('theme', theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  };

  // URL Routing Effect
  useEffect(() => {
    const handleUrlChange = () => {
      const path = window.location.pathname;
      const params = new URLSearchParams(window.location.search);

      // Handle ?song= query parameter
      const songParam = params.get('song');
      if (songParam) {
        setViewingSongId(songParam);
        setCurrentView('song');
        window.history.replaceState({}, '', `/song/${songParam}`);
        return;
      }

      if (path === '/create' || path === '/') {
        setCurrentView('create');
        setMobileShowList(false);
      } else if (path === '/library') {
        setCurrentView('library');
      } else if (path.startsWith('/@')) {
        const username = path.substring(2);
        if (username) {
          setViewingUsername(username);
          setCurrentView('profile');
        }
      } else if (path.startsWith('/song/')) {
        const songId = path.substring(6);
        if (songId) {
          setViewingSongId(songId);
          setCurrentView('song');
        }
      } else if (path.startsWith('/playlist/')) {
        const playlistId = path.substring(10);
        if (playlistId) {
          setViewingPlaylistId(playlistId);
          setCurrentView('playlist');
        }
      } else if (path === '/search') {
        setCurrentView('search');
      } else if (path === '/news') {
        setCurrentView('news');
      } else if (path === '/studio') {
        setCurrentView('studio');
      }
    };

    handleUrlChange();

    window.addEventListener('popstate', handleUrlChange);
    return () => window.removeEventListener('popstate', handleUrlChange);
  }, []);

  // Ouverture par défaut sur le profil de l'utilisateur.
  //
  // Ne s'applique QU'À la racine (`/`) : toute autre route a été demandée
  // explicitement — lien partagé, rechargement sur /library — et doit être
  // respectée. Attend la fin du chargement de l'auth, sinon le nom
  // d'utilisateur n'est pas encore connu et la redirection viserait `/@`.
  // Le drapeau évite de ramener l'utilisateur au profil s'il navigue ailleurs
  // pendant que l'auth se résout.
  const landedOnProfileRef = useRef(false);
  useEffect(() => {
    if (!OPEN_ON_PROFILE) return;
    if (landedOnProfileRef.current) return;
    if (authLoading) return;
    if (window.location.pathname !== '/') return;
    if (!user?.username) return;   // non connecté : on reste sur Créer
    landedOnProfileRef.current = true;
    setViewingUsername(user.username);
    setCurrentView('profile');
    window.history.replaceState({}, '', `/@${user.username}`);
  }, [authLoading, user]);

  // Load Songs Effect
  useEffect(() => {
    if (!isAuthenticated || !token) return;

    const loadSongs = async () => {
      try {
        // One conversion for every list (services/songMapper.ts).
        const mapSong = toSong;

        // Load my songs (always works)
        const mySongsRes = await songsApi.getMySongs(token);
        const mySongs = mySongsRes.songs.map(mapSong);

        // Load liked songs (may fail — don't block)
        let likedSongs: Song[] = [];
        try {
          const likedSongsRes = await songsApi.getLikedSongs(token);
          likedSongs = (likedSongsRes.songs || []).map(mapSong);
        } catch {}

        const songsMap = new Map<string, Song>();
        // Liked first, then my songs overwrite — my songs have full data (lrc, bpm, etc)
        [...likedSongs, ...mySongs].forEach(s => songsMap.set(s.id, s));

        setSongs(prev => {
          const generatingSongs = prev.filter(s => s.isGenerating);
          const loadedSongs = Array.from(songsMap.values());
          return [...generatingSongs, ...loadedSongs];
        });

        const likedIds = new Set(likedSongs.map(s => s.id));
        setLikedSongIds(likedIds);

      } catch (error) {
        console.error('Failed to load songs:', error);
      }
    };

    loadSongs();
  }, [isAuthenticated, token]);

  const loadReferenceTracks = useCallback(async () => {
    if (!isAuthenticated || !token) return;
    try {
      const response = await fetch('/api/reference-tracks', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) return;
      const data = await response.json();
      setReferenceTracks(data.tracks || []);
    } catch (error) {
      console.error('Failed to load reference tracks:', error);
    }
  }, [isAuthenticated, token]);

  // An import made in the Create panel (an upload, a reversed copy) goes into the workspace open, like a generated
  // song; it is filed before the lists are refreshed, so it does not show in "My workspace" meanwhile.
  const handleImportCreated = useCallback(async (trackId: string) => {
    const workspaceId = activeWorkspaceIdRef.current;
    if (workspaceId && token) {
      try {
        await playlistsApi.addSong(workspaceId, `upload_${trackId}`, token);
      } catch (error) {
        console.error('Failed to file the import in the workspace:', error);
      }
      await refreshWorkspaceSongIdsRef.current?.();
      await refreshActiveWorkspaceSongIdsRef.current?.(workspaceId);
    }
    await loadReferenceTracks();
  }, [token, loadReferenceTracks]);

  // Load reference tracks for Library
  useEffect(() => {
    loadReferenceTracks();
  }, [loadReferenceTracks]);

  useEffect(() => {
    if (currentView === 'library') {
      loadReferenceTracks();
    }
  }, [currentView, loadReferenceTracks]);


  // Refresh songs list (called when any job completes successfully)
  const refreshSongsList = useCallback(async () => {
    if (!token) return;
    try {
      const response = await songsApi.getMySongs(token);
      const loadedSongs: Song[] = response.songs.map(toSong);

      // Preserve any generating songs that aren't in the loaded list
      setSongs(prev => {
        // Keep only generating songs that aren't in the loaded list
        const stillGenerating = prev.filter(s => s.isGenerating && !loadedSongs.some(l => l.id === s.id));
        const mergedSongs = [...stillGenerating, ...loadedSongs];
        // Sort by creation date, newest first. Defensif : un objet chanson
        // construit ailleurs (ex. PlaylistDetail.tsx avant correctif) peut
        // avoir createdAt manquant/invalide — on le traite comme "le plus
        // ancien" plutot que de planter tout le rendu (voir le crash
        // "createdAt is undefined" en passant de Playlist a Creer).
        const time = (s: Song) => {
          const t = s.createdAt?.getTime?.();
          return Number.isFinite(t) ? t! : 0;
        };
        return mergedSongs.sort((a, b) => time(b) - time(a));
      });

      // The detail panel and the player hold their own copy of the song: give them the cover that has just arrived.
      setSelectedSong(prev => withFreshCover(prev, loadedSongs));
      setCurrentSong(prev => withFreshCover(prev, loadedSongs));

      // If the current selection was a temp/generating song, replace it with newest real song
      const current = selectedSongRef.current;
      if (current?.isGenerating || (current && !loadedSongs.some(s => s.id === current.id))) {
        setSelectedSong(loadedSongs[0] ?? null);
      }
    } catch (error) {
      console.error('Failed to refresh songs:', error);
    }
  }, [token]);

  // The generations (components/useGenerationJobs.ts).
  const {
    isGenerating, activeJobCount, pendingClickCount, handleGenerate, cancelGeneration, resetSingleJob,
    cancelAllGenerations, resetGeneration, waitForJobsToDrain, incrementPendingClicks, decrementPendingClicks,
    registerPreflightAbort, unregisterPreflightAbort, createTempSongForClick, updateTempSongForClick,
    removeTempSongForClick,
  } = useGenerationJobs({
    token, isAuthenticated, user, t, setSongs, setSelectedSong, setShowRightSidebar, setShowUsernameModal, setCurrentView,
    setMobileShowList, showToast, refreshSongsList, activeWorkspaceIdRef, refreshWorkspaceSongIdsRef,
    refreshActiveWorkspaceSongIdsRef,
  });



  const toggleLike = async (songId: string) => {
    if (!token) return;

    const isLiked = likedSongIds.has(songId);

    // Optimistic update
    setLikedSongIds(prev => {
      const next = new Set(prev);
      if (isLiked) next.delete(songId);
      else next.add(songId);
      return next;
    });

    setSongs(prev => prev.map(s => {
      if (s.id === songId) {
        const newCount = (s.likeCount || 0) + (isLiked ? -1 : 1);
        return { ...s, likeCount: Math.max(0, newCount) };
      }
      return s;
    }));

    if (selectedSong?.id === songId) {
      setSelectedSong(prev => prev ? {
        ...prev,
        likeCount: Math.max(0, (prev.likeCount || 0) + (isLiked ? -1 : 1))
      } : null);
    }

    // Persist to database
    try {
      await songsApi.toggleLike(songId, token);
    } catch (error) {
      console.error('Failed to toggle like:', error);
      // Revert on error
      setLikedSongIds(prev => {
        const next = new Set(prev);
        if (isLiked) next.add(songId);
        else next.delete(songId);
        return next;
      });
    }
  };

  const handleDeleteSong = (song: Song) => {
    handleDeleteSongs([song]);
  };

  const handleDeleteSongs = (songsToDelete: Song[]) => {
    if (!token || songsToDelete.length === 0) return;

    const isSingle = songsToDelete.length === 1;
    const title = isSingle ? t('confirmDeleteTitle') : t('confirmDeleteManyTitle');
    const message = isSingle
      ? t('deleteSongConfirm').replace('{title}', songsToDelete[0].title)
      : t('deleteSongsConfirm').replace('{count}', String(songsToDelete.length));

    setConfirmDialog({
      title,
      message,
      onConfirm: async () => {
        setConfirmDialog(null);

        const idsToDelete = new Set(songsToDelete.map(song => song.id));
        const succeeded: string[] = [];
        const failed: string[] = [];

        for (const song of songsToDelete) {
          try {
            await songsApi.deleteSong(song.id, token!);
            succeeded.push(song.id);
          } catch (error) {
            console.error('Failed to delete song:', error);
            failed.push(song.id);
          }
        }

        if (succeeded.length > 0) {
          setSongs(prev => prev.filter(s => !idsToDelete.has(s.id) || failed.includes(s.id)));

          setLikedSongIds(prev => {
            const next = new Set(prev);
            succeeded.forEach(id => next.delete(id));
            return next;
          });

          if (selectedSong?.id && succeeded.includes(selectedSong.id)) {
            setSelectedSong(null);
          }

          if (currentSong?.id && succeeded.includes(currentSong.id)) {
            setCurrentSong(null);
            setIsPlaying(false);
            if (audioRef.current) {
              audioRef.current.pause();
              audioRef.current.src = '';
            }
          }

          setPlayQueue(prev => prev.filter(s => !idsToDelete.has(s.id) || failed.includes(s.id)));
        }

        if (failed.length > 0) {
          showToast(t('songsDeletedPartial').replace('{succeeded}', String(succeeded.length)).replace('{total}', String(songsToDelete.length)), 'error');
        } else if (isSingle) {
          showToast(t('songDeleted'));
        } else {
          showToast(t('songsDeletedSuccess'));
        }
      },
    });
  };

  const handleDeleteReferenceTrack = (trackId: string) => {
    if (!token) return;

    setConfirmDialog({
      title: t('delete'),
      message: t('deleteUploadConfirm'),
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          const response = await fetch(`/api/reference-tracks/${trackId}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token!}` }
          });
          if (!response.ok) {
            throw new Error('Failed to delete upload');
          }
          setReferenceTracks(prev => prev.filter(track => track.id !== trackId));
          showToast(t('songDeleted'));
        } catch (error) {
          console.error('Failed to delete upload:', error);
          showToast(t('failedToDeleteSong'), 'error');
        }
      },
    });
  };

  const createPlaylist = async (name: string, description: string) => {
    if (!token) return;
    try {
      const res = await playlistsApi.create(name, description, true, token, creatingPlaylistKind);
      setPlaylists(prev => [res.playlist, ...prev]);

      if (songToAddToPlaylist) {
        // Meme exclusivite que addSongToPlaylist — voir son commentaire.
        if (creatingPlaylistKind === 'workspace') {
          await playlistsApi.removeSongFromAllWorkspaces(songToAddToPlaylist.id, token);
        }
        await playlistsApi.addSong(res.playlist.id, songToAddToPlaylist.id, token);
        setSongToAddToPlaylist(null);
        playlistsApi.getMyPlaylists(token).then(r => setPlaylists(r.playlists)).catch(() => {});
        // Meme oubli que addSongToPlaylist avait eu la fois precedente :
        // creer un NOUVEL espace "a la volee" (plutot que d'en choisir un
        // deja existant) est un chemin de code distinct, qui n'appelait
        // jamais refreshWorkspaceSongIds — la chanson restait visible a
        // tort dans "Mon espace de travail" jusqu'a rechargement complet.
        if (creatingPlaylistKind === 'workspace') {
          refreshWorkspaceSongIds();
          if (activeWorkspaceFilter) {
            refreshActiveWorkspaceSongIds(activeWorkspaceFilter.id);
          }
        }
      }
      showToast(creatingPlaylistKind === 'workspace' ? t('workspaceCreated') : t('playlistCreated'));
    } catch (error) {
      console.error('Create playlist error:', error);
      showToast(t('failedToCreatePlaylist'), 'error');
    }
  };

  const openAddToPlaylistModal = (song: Song) => {
    setSongToAddToPlaylist(song);
    setAddingToKind('playlist');
    setIsAddToPlaylistModalOpen(true);
  };

  const openAddToWorkspaceModal = (song: Song) => {
    setSongToAddToPlaylist(song);
    setAddingToKind('workspace');
    setIsAddToPlaylistModalOpen(true);
  };

  const addSongToPlaylist = async (playlistId: string) => {
    if (!songToAddToPlaylist || !token) return;
    try {
      // Exclusivite d'appartenance pour les espaces de travail : retire
      // d'abord le morceau de TOUT espace ou il se trouvait deja, sinon
      // l'ajout se contentait de dupliquer sa presence dans les deux — le
      // morceau devient visible dans deux espaces a la fois au lieu d'un
      // vrai deplacement. Les playlists classiques restent many-to-many,
      // pas de retrait pour elles.
      if (addingToKind === 'workspace') {
        await playlistsApi.removeSongFromAllWorkspaces(songToAddToPlaylist.id, token);
      }
      await playlistsApi.addSong(playlistId, songToAddToPlaylist.id, token);
      setSongToAddToPlaylist(null);
      showToast(t('songAddedToPlaylist'));
      playlistsApi.getMyPlaylists(token).then(r => setPlaylists(r.playlists)).catch(() => {});
      // Rafraichit l'union des chansons "dans un espace" — sans ca, une
      // chanson qu'on vient de ranger dans un espace resterait visible
      // dans "Mon espace de travail" jusqu'au prochain rechargement complet.
      if (addingToKind === 'workspace') {
        refreshWorkspaceSongIds();
        // Si on est DEJA a l'interieur d'un espace au moment du
        // deplacement (activeWorkspaceFilter non nul), son contenu affiche
        // peut avoir change — soit le morceau vient d'en partir, soit (cas
        // rare) on l'a re-ajoute au meme espace. Toujours sur, jamais nuisible.
        if (activeWorkspaceFilter) {
          refreshActiveWorkspaceSongIds(activeWorkspaceFilter.id);
        }
      }
    } catch (error) {
      console.error('Add song error:', error);
      showToast(t('failedToAddSong'), 'error');
    }
  };

  const handleNavigateToPlaylist = (playlistId: string) => {
    setViewingPlaylistId(playlistId);
    setCurrentView('playlist');
    window.history.pushState({}, '', `/playlist/${playlistId}`);
  };

  // Clic sur une carte "Espace de travail" (onglet Bibliotheque) : bascule
  // vers l'onglet Creer, filtre la liste sur les chansons de cet espace, et
  // le fil d'Ariane de SongList affiche son vrai nom. Distinct de
  // handleNavigateToPlaylist : les cartes "Playlist" classiques continuent
  // d'ouvrir la page PlaylistDetail separee, comportement inchange.
  //
  // La liste des chansons n'est PAS disponible sur l'objet `workspace` recu
  // (issu de GET /playlists, qui ne renvoie qu'un COUNT) — il faut refaire
  // l'appel GET /playlists/:id ici, au moment du clic, exactement comme le
  // fait PlaylistDetail.tsx.
  // Recharge les identifiants de l'espace ACTUELLEMENT affiche (distinct de
  // refreshWorkspaceSongIds, qui couvre l'union de TOUS les espaces pour la
  // vue par defaut). Factorise depuis handleSelectWorkspace pour etre
  // reutilisable apres qu'un morceau ait bouge pendant qu'on est deja a
  // l'interieur d'un espace — sans ca, deplacer un morceau hors de l'espace
  // affiche le laissait visible a tort jusqu'a un nouveau clic sur la carte.
  const refreshActiveWorkspaceSongIds = useCallback(async (workspaceId: string) => {
    if (!token) return;
    try {
      const res = await playlistsApi.getPlaylist(workspaceId, token);
      setActiveWorkspaceSongIds(new Set((res.songs || []).map((s: any) => s.id)));
    } catch (e) {
      console.error('Failed to refresh active workspace songs:', e);
    }
  }, [token]);
  refreshActiveWorkspaceSongIdsRef.current = refreshActiveWorkspaceSongIds;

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

  const handleSelectWorkspace = async (workspace: Playlist) => {
    setActiveWorkspaceFilter(workspace);
    setActiveWorkspaceSongIds(null); // vide pendant le chargement
    setCurrentView('create');
    setMobileShowList(false);
    refreshActiveWorkspaceSongIds(workspace.id);
  };

  // Retour vers la bibliotheque pour choisir un AUTRE espace — avant ce
  // correctif, on se contentait d'effacer le filtre en restant dans l'onglet
  // Creer, ce qui ne permettait pas de re-selectionner un espace different.
  const handleBackToWorkspaces = () => {
    setActiveWorkspaceFilter(null);
    setActiveWorkspaceSongIds(null);
    setLibraryInitialTab('workspaces');
    setCurrentView('library');
  };

  // Distinct de handleBackToWorkspaces : reste dans l'onglet Creer, efface
  // juste le filtre pour retomber sur "Mon espace de travail". Le seul
  // retour possible auparavant demandait un aller-retour complet par
  // Bibliotheque > Tous les titres > Creer.
  const handleClearWorkspaceFilter = () => {
    setActiveWorkspaceFilter(null);
    setActiveWorkspaceSongIds(null);
  };

  // Renommage de l'espace de travail actuellement affiche. Jamais appelable
  // sur "Mon espace de travail" (virtuel — voir SongList.tsx, le bouton
  // d'edition n'apparait que si activeWorkspaceFilter est un vrai espace).
  const handleRenameWorkspace = async (newName: string) => {
    if (!activeWorkspaceFilter || !token) return;
    try {
      const res = await playlistsApi.update(activeWorkspaceFilter.id, { name: newName }, token);
      // Met a jour l'espace actif (affichage immediat dans le fil d'Ariane)
      // ET la liste globale (pour que la grille de la Bibliotheque reflete
      // le nouveau nom sans necessiter un rechargement).
      setActiveWorkspaceFilter(res.playlist);
      setPlaylists(prev => prev.map(p => p.id === res.playlist.id ? res.playlist : p));
    } catch (error) {
      console.error('Failed to rename workspace:', error);
      showToast(t('failedToRenameWorkspace'), 'error');
    }
  };

  const handleUseAsReference = (song: Song) => {
    if (!song.audioUrl) return;
    // Meme correctif que handleCoverSong ci-dessous : mode explicite plutot
    // que de deriver taskType du mode deja actif au moment du clic.
    setPendingAudioSelection({ target: 'reference', url: song.audioUrl, title: song.title, mode: 'inspiration' });
    setCurrentView('create');
    setMobileShowList(false);
  };

  const handleCoverSong = (song: Song) => {
    if (!song.audioUrl) return;
    // mode: 'cover' explicite — sans lui, CreatePanel derivait taskType du
    // mode DEJA actif au moment du clic (ex: Inspiration), pas de
    // l'intention reelle de "Reprendre la chanson (Cover)". L'audio se
    // chargeait bien, mais la section Cover ne s'affichait jamais quand on
    // declenchait l'action depuis un autre mode que Cover.
    // meta: the cover keeps the source's lyrics, tempo, key and language; only the style changes.
    setPendingAudioSelection({ target: 'source', url: song.audioUrl, title: song.title, mode: 'cover', meta: coverMetaFromSong(song) });
    setCurrentView('create');
    setMobileShowList(false);
  };

  const handleUseUploadAsReference = (track: { audio_url: string; filename: string }) => {
    setPendingAudioSelection({
      target: 'reference',
      url: track.audio_url,
      title: track.filename.replace(/\.[^/.]+$/, ''),
    });
    setCurrentView('create');
    setMobileShowList(false);
  };

  const handleCoverUpload = (track: UploadTrackLike) => {
    // Like a song's Cover: the Cover mode, and the lyrics, tempo, key and language of the import's analysis.
    setPendingAudioSelection({
      target: 'source',
      url: track.audio_url,
      title: track.filename.replace(/\.[^/.]+$/, ''),
      mode: 'cover',
      meta: coverMetaFromSong(coverSongFromImport(track)),
    });
    setCurrentView('create');
    setMobileShowList(false);
  };

  const handleBackFromPlaylist = () => {
    setViewingPlaylistId(null);
    // Atterrit sur l'onglet Playlists plutot que "Tous" — sert aussi bien le
    // bouton retour manuel que la suppression (les deux appellent onBack,
    // donc cette meme fonction), repondant a la demande d'une redirection
    // plus logique apres suppression d'une playlist.
    setLibraryInitialTab('playlists');
    setCurrentView('library');
    window.history.pushState({}, '', '/library');
  };

  // Retire une playlist supprimee de l'etat local — sans ceci, la carte
  // restait visible dans la grille apres suppression (App.tsx n'etait
  // jamais prevenu), et un clic dessus tentait de rouvrir un id qui
  // n'existe plus cote serveur (404 "Playlist not found"), necessitant un
  // rechargement complet pour purger l'entree fantome.
  const handlePlaylistDeleted = (deletedId: string) => {
    setPlaylists(prev => prev.filter(p => p.id !== deletedId));
    // Si l'espace supprime contenait des chansons, elles doivent redevenir
    // visibles dans "Mon espace de travail" — meme logique que le retrait
    // d'une chanson unique (voir onSongRemovedFromPlaylist).
    refreshWorkspaceSongIds();
  };

  const openVideoGenerator = (song: Song) => {
    if (isPlaying) {
      setIsPlaying(false);
      if (audioRef.current) audioRef.current.pause();
    }
    setSongForVideo(song);
    setIsVideoModalOpen(true);
  };

  const openCoverRegen = (song: Song) => {
    // Don't pause playback here — cover regen is non-destructive and the
    // modal is small enough that the user may want to keep listening.
    setSongForCoverRegen(song);
  };

  // Apply the new cover URL to local state without a full /api/songs reload
  // (the backend already wrote songs.cover_url; we just need the UI to
  // reflect it). Cache-bust by appending a timestamp so <img> re-fetches.
  const applyCoverUpdate = useCallback((songId: string, coverUrl: string) => {
    const bust = `${coverUrl}${coverUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
    setSongs(prev => prev.map(s => s.id === songId ? { ...s, coverUrl: bust } : s));
    setSelectedSong(prev => prev?.id === songId ? { ...prev, coverUrl: bust } : prev);
    setSongForVideo(prev => prev?.id === songId ? { ...prev, coverUrl: bust } : prev);
    // An import's cover: the library list draws imports from the reference tracks.
    if (songId.startsWith('upload_')) {
      const trackId = songId.slice('upload_'.length);
      setReferenceTracks(prev => prev.map(t => t.id === trackId ? { ...t, cover_url: bust } : t));
    }
  }, []);

  // Handle username setup
  const handleUsernameSubmit = async (username: string) => {
    await setupUser(username);
    setShowUsernameModal(false);
  };

  // Render Layout Logic
  const renderContent = () => {
    switch (currentView) {
      case 'library': {
        const allSongs = user ? songs.filter(s => s.userId === user.id) : [];
        return (
          <LibraryView
            allSongs={allSongs}
            likedSongs={songs.filter(s => likedSongIds.has(s.id))}
            playlists={regularPlaylists}
            workspaces={workspaces}
            initialTab={libraryInitialTab}
            referenceTracks={referenceTracks}
            onPlaySong={playSong}
            onCreatePlaylist={() => {
              setSongToAddToPlaylist(null);
              setCreatingPlaylistKind('playlist');
              setIsCreatePlaylistModalOpen(true);
            }}
            onCreateWorkspace={() => {
              setSongToAddToPlaylist(null);
              setCreatingPlaylistKind('workspace');
              setIsCreatePlaylistModalOpen(true);
            }}
            onSelectPlaylist={(p) => handleNavigateToPlaylist(p.id)}
            onSelectWorkspace={handleSelectWorkspace}
            onAddToPlaylist={openAddToPlaylistModal}
            onAddToWorkspace={openAddToWorkspaceModal}
            onCoverSong={handleCoverSong}
            onUseAsReference={handleUseAsReference}
            onOpenVideo={openVideoGenerator}
            onReusePrompt={handleReuse}
            onDeleteSong={handleDeleteSong}
            onDeleteReferenceTrack={handleDeleteReferenceTrack}
          />
        );
      }

      case 'profile':
        if (!viewingUsername) return null;
        return (
          <UserProfile
            username={viewingUsername}
            onBack={handleBackFromProfile}
            onPlaySong={playSong}
            onNavigateToProfile={handleNavigateToProfile}
            onNavigateToPlaylist={handleNavigateToPlaylist}
            currentSong={currentSong}
            isPlaying={isPlaying}
            likedSongIds={likedSongIds}
            onToggleLike={toggleLike}
          />
        );

      case 'playlist':
        if (!viewingPlaylistId) return null;
        return (
          <PlaylistDetail
            playlistId={viewingPlaylistId}
            onBack={handleBackFromPlaylist}
            onPlaylistDeleted={handlePlaylistDeleted}
            onSongRemovedFromPlaylist={refreshWorkspaceSongIds}
            onPlaySong={playSong}
            onSelect={(s) => {
              setSelectedSong(s);
              setShowRightSidebar(true);
            }}
            onNavigateToProfile={handleNavigateToProfile}
          />
        );

      case 'song':
        if (!viewingSongId) return null;
        return (
          <SongProfile
            songId={viewingSongId}
            onBack={handleBackFromSong}
            onPlay={playSong}
            onNavigateToProfile={handleNavigateToProfile}
            currentSong={currentSong}
            isPlaying={isPlaying}
            likedSongIds={likedSongIds}
            onToggleLike={toggleLike}
          />
        );

      case 'search':
        return (
          <SearchPage
            onPlaySong={playSong}
            currentSong={currentSong}
            isPlaying={isPlaying}
            onNavigateToProfile={handleNavigateToProfile}
            onNavigateToSong={handleNavigateToSong}
            onNavigateToPlaylist={handleNavigateToPlaylist}
          />
        );

      case 'training':
        return <TrainingPanel />;

      case 'tools':
        return <ToolsPanel />;

      case 'news':
        return <NewsPage />;

      case 'studio':
        return null; // kept alive apart (see studioPage), so that the editor keeps its work when another page is shown

      case 'create':
      default:
        // Filtre par espace de travail actif (voir handleSelectWorkspace) :
        // s'appuie sur activeWorkspaceSongIds, charge par appel API separe.
        //
        // Sans espace explicitement selectionne, "Mon espace de travail"
        // (virtuel — aucune ligne en base, voir session du 25/08/2026)
        // exclut tout ce qui appartient DEJA a un espace nomme : une
        // chanson rangee ailleurs ne doit pas rester visible aussi dans la
        // vue par defaut.
        // A card being made shows in the workspace it was asked from (its id is not in any workspace yet).
        const displayedSongs = activeWorkspaceFilter
          ? songs.filter(s => s.isGenerating ? s.workspaceId === activeWorkspaceFilter.id : activeWorkspaceSongIds?.has(s.id))
          : songs.filter(s => s.isGenerating ? !s.workspaceId : !songsInAnyWorkspace.has(s.id));
        // Imports follow the same rule (the interface knows them as "upload_<id>").
        const inView = (id: string) => activeWorkspaceFilter ? Boolean(activeWorkspaceSongIds?.has(id)) : !songsInAnyWorkspace.has(id);
        const displayedTracks = referenceTracks.filter(t => inView(`upload_${t.id}`));
        return (
          <div className="flex h-full overflow-hidden relative w-full md:p-px">
            {/* Create Panel */}
            <div
              className={`
                ${mobileShowList ? 'hidden md:block' : 'w-full'}
                md:block flex-shrink-0 h-full bg-zinc-50 dark:bg-suno-panel relative z-10 transition-colors duration-300 md:rounded-[20px] md:overflow-hidden md:ring-1 ring-zinc-300/70 dark:ring-white/[0.07]
              `}
              style={{ width: window.innerWidth >= 768 ? leftPanel.width : undefined }}
            >
              <CreatePanel
                onReferenceTracksChanged={loadReferenceTracks}
                onImportCreated={handleImportCreated}
                onGenerate={handleGenerate}
                isGenerating={isGenerating}
                activeJobCount={totalGenerationSlots(activeJobCount, pendingClickCount)}
                initialData={reuseData}
                createdSongs={songs}
                importedSongs={importedSongsForCover}
                pendingAudioSelection={pendingAudioSelection}
                onAudioSelectionApplied={() => setPendingAudioSelection(null)}
                onSongCreated={(song: any) => {
                  // Le backend renvoie la ligne brute en snake_case — sans
                  // cette conversion, la chanson reste techniquement dans
                  // songs[] mais s'affiche mal (audioUrl/coverUrl/createdAt
                  // absents), invisible jusqu'a un rechargement complet qui
                  // repasse par le VRAI chemin de recuperation (mapSong,
                  // ci-dessus dans ce fichier). Champs specifiques a la
                  // generation IA (ditModel, lmModel, etc.) volontairement
                  // absents ici : une chanson enregistree au micro n'en a
                  // jamais.
                  setSongs(prev => [toSong(song), ...prev]);
                  refreshWorkspaceSongIds();
                }}
                waitForJobsToDrain={waitForJobsToDrain}
                incrementPendingClicks={incrementPendingClicks}
                decrementPendingClicks={decrementPendingClicks}
                createTempSongForClick={createTempSongForClick}
                updateTempSongForClick={updateTempSongForClick}
                removeTempSongForClick={removeTempSongForClick}
                registerPreflightAbort={registerPreflightAbort}
                unregisterPreflightAbort={unregisterPreflightAbort}
              />
            </div>
            {leftPanel.handle}

            {/* Song List */}
            <div className={`
              ${!mobileShowList ? 'hidden md:flex' : 'flex'}
              flex-1 flex-col h-full overflow-hidden bg-white dark:bg-suno-DEFAULT transition-colors duration-300 md:rounded-[20px] md:ring-1 ring-zinc-300/70 dark:ring-white/[0.07]
            `}>
              <SongList
                songs={displayedSongs}
                currentSong={currentSong}
                selectedSong={selectedSong}
                likedSongIds={likedSongIds}
                isPlaying={isPlaying}
                referenceTracks={displayedTracks}
                activeWorkspaceName={activeWorkspaceFilter?.name}
                onBackToWorkspaces={handleBackToWorkspaces}
                onClearWorkspaceFilter={handleClearWorkspaceFilter}
                onRenameWorkspace={handleRenameWorkspace}
                onPlay={playSong}
                onSelect={(s) => {
                  setSelectedSong(s);
                  setShowRightSidebar(true);
                }}
                onToggleLike={toggleLike}
                onAddToPlaylist={openAddToPlaylistModal}
                onAddToWorkspace={openAddToWorkspaceModal}
                onOpenVideo={openVideoGenerator}
                onOpenCoverRegen={openCoverRegen}
                onShowDetails={handleShowDetails}
                onNavigateToProfile={handleNavigateToProfile}
                onReusePrompt={handleReuse}
                onDelete={handleDeleteSong}
                onDeleteMany={handleDeleteSongs}
                onUseAsReference={handleUseAsReference}
                onCoverSong={handleCoverSong}
                onUseUploadAsReference={handleUseUploadAsReference}
                onCoverUpload={handleCoverUpload}
                onSongUpdate={handleSongUpdate}
                onCancelJob={cancelGeneration}
                onResetJob={resetSingleJob}
                // « Tout annuler » arrete aussi la generation en cours sur le GPU (reset) : le simple cancel-all ne
                // faisait que la marquer annulee, le moteur la menait a son terme (~30 s de GPU pour rien).
                onCancelAll={resetGeneration}
                onResetAll={resetGeneration}
                activeJobCount={totalGenerationSlots(activeJobCount, pendingClickCount)}
              />
            </div>

            {/* Right Sidebar */}
            {showRightSidebar && selectedSong && (
              <>
              {rightPanel.handle}
              <div
                className="hidden xl:block flex-shrink-0 h-full bg-zinc-50 dark:bg-suno-panel relative z-10 transition-colors duration-300 rounded-[20px] overflow-hidden ring-1 ring-zinc-300/70 dark:ring-white/[0.07]"
                style={{ width: rightPanel.width }}
              >
                <RightSidebar
                  song={selectedSong}
                  onClose={() => setShowRightSidebar(false)}
                  onOpenVideo={() => selectedSong && openVideoGenerator(selectedSong)}
                  onOpenCoverRegen={() => selectedSong && openCoverRegen(selectedSong)}
                  onReuse={handleReuse}
                  onSongUpdate={handleSongUpdate}
                  onNavigateToProfile={handleNavigateToProfile}
                  onNavigateToSong={handleNavigateToSong}
                  isLiked={selectedSong ? likedSongIds.has(selectedSong.id) : false}
                  onToggleLike={toggleLike}
                  onDelete={handleDeleteSong}
                  onPlay={playSong}
                  isPlaying={isPlaying}
                  currentSong={currentSong}
                />
              </div>
              </>
            )}

            {/* Mobile Toggle Button */}
            <div className="md:hidden absolute top-4 right-4 z-50">
              <button
                onClick={() => setMobileShowList(!mobileShowList)}
                className="bg-zinc-800 text-white px-4 py-2 rounded-full shadow-lg border border-white/10 flex items-center gap-2 text-sm font-bold"
              >
                {mobileShowList ? t('createSong') : t('viewList')}
                <List size={16} />
              </button>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="flex flex-col h-screen bg-white dark:bg-suno-DEFAULT text-zinc-900 dark:text-white font-sans antialiased selection:bg-pink-500/30 transition-colors duration-300">
      {authLoading && (
        <div className="bg-zinc-800 text-zinc-300 text-xs text-center py-1.5 flex items-center justify-center gap-2 flex-shrink-0">
          <div className="w-3 h-3 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
          {t('connectingToServer') || 'Connecting to server...'}
        </div>
      )}
      {/* The four panels (menu, create, workspace, song details) are rounded cards (20 px) on a darker ground, 10 px apart. */}
      <div className="flex-1 flex overflow-hidden md:p-2.5 md:gap-2.5 bg-zinc-200 dark:bg-black">
        <Sidebar
          currentView={currentView}
          isGenerating={isGenerating || songs.some(s => s.isGenerating)}
          onNavigateHome={() => {
            if (user?.username) {
              handleNavigateToProfile(user.username);
            } else {
              setCurrentView('create');
            }
          }}
          onNavigate={(v) => {
            setCurrentView(v);
            if (v === 'create') {
              setMobileShowList(false);
              window.history.pushState({}, '', '/');
            } else if (v === 'library') {
              window.history.pushState({}, '', '/library');
            } else if (v === 'search') {
              window.history.pushState({}, '', '/search');
            } else if (v === 'news') {
              window.history.pushState({}, '', '/news');
            } else if (v === 'studio') {
              window.history.pushState({}, '', '/studio');
            }
            if (isMobile) setShowLeftSidebar(false);
          }}
          theme={theme}
          onToggleTheme={toggleTheme}
          user={user}
          onLogin={() => setShowUsernameModal(true)}
          onLogout={logout}
          onOpenSettings={() => setShowSettingsModal(true)}
          isOpen={showLeftSidebar}
          onToggle={() => setShowLeftSidebar(!showLeftSidebar)}
        />

        <main className={`flex-1 flex overflow-hidden relative ${currentView === 'create' ? '' : 'md:rounded-[20px] md:ring-1 ring-zinc-300/70 dark:ring-white/[0.07]'}`}>
          {/* A page loaded on demand shows an empty area for the moment it takes to arrive (a local file: very short). */}
          <Suspense fallback={<div className="flex-1" data-testid="page-loading" />}>
            {renderContent()}
          </Suspense>
          {(studioOpened || currentView === 'studio') && (
            <div className={currentView === 'studio' ? 'contents' : 'hidden'} data-testid="studio-host">
              <Suspense fallback={currentView === 'studio' ? <div className="flex-1" data-testid="page-loading" /> : null}>
              <StudioPage
                songs={songs}
                workspaces={workspaces.map(w => ({ id: w.id, name: w.name }))}
                songsInAnyWorkspace={songsInAnyWorkspace}
                loadWorkspaceSongs={loadStudioWorkspaceSongs}
                onGenerateInstrument={generateStudioInstrument}
                onDeleteSongs={handleDeleteSongs}
                uploadAudio={async (file: File) => (await generateApi.uploadAudio(file, token!)).url}
                onExportMix={exportStudioMix}
                onStretch={(file: File, ratio: number) => songsApi.stretchSongAudio(file, ratio, token!)}
                projectsApi={studioProjects}
                active={currentView === 'studio'}
                incoming={studioIncoming}
                onIncomingDone={() => setStudioIncoming(null)}
              />
              </Suspense>
            </div>
          )}
        </main>
      </div>

      {(currentSong || selectedSong) && <Player
        currentSong={currentSong || selectedSong}
        isPlaying={isPlaying}
        onTogglePlay={togglePlay}
        currentTime={currentTime}
        duration={duration}
        onSeek={handleSeek}
        onNext={playNext}
        onPrevious={playPrevious}
        volume={volume}
        onVolumeChange={setVolume}
        playbackRate={playbackRate}
        onPlaybackRateChange={setPlaybackRate}
        audioRef={audioRef}
        isShuffle={isShuffle}
        onToggleShuffle={() => setIsShuffle(!isShuffle)}
        repeatMode={repeatMode}
        onToggleRepeat={() => setRepeatMode(prev => prev === 'none' ? 'all' : prev === 'all' ? 'one' : 'none')}
        isLiked={currentSong ? likedSongIds.has(currentSong.id) : false}
        onToggleLike={() => currentSong && toggleLike(currentSong.id)}
        onNavigateToSong={handleNavigateToSong}
        onOpenVideo={() => currentSong && openVideoGenerator(currentSong)}
        onReusePrompt={() => currentSong && handleReuse(currentSong)}
        onAddToPlaylist={() => currentSong && openAddToPlaylistModal(currentSong)}
        onDelete={() => currentSong && handleDeleteSong(currentSong)}
        onPlayFirst={playFirst}
      />}

      <CreatePlaylistModal
        isOpen={isCreatePlaylistModalOpen}
        onClose={() => setIsCreatePlaylistModalOpen(false)}
        onCreate={createPlaylist}
        kind={creatingPlaylistKind}
      />
      <AddToPlaylistModal
        isOpen={isAddToPlaylistModalOpen}
        onClose={() => setIsAddToPlaylistModalOpen(false)}
        kind={addingToKind}
        playlists={addingToKind === 'workspace' ? workspaces : regularPlaylists}
        onSelect={addSongToPlaylist}
        onCreateNew={() => {
          setIsAddToPlaylistModalOpen(false);
          setCreatingPlaylistKind(addingToKind);
          setIsCreatePlaylistModalOpen(true);
        }}
      />
      <Toast
        message={toast.message}
        type={toast.type}
        isVisible={toast.isVisible}
        onClose={closeToast}
        duration={toast.type === 'error' ? 8000 : 3000}
      />
      <VideoGeneratorModal
        isOpen={isVideoModalOpen}
        onClose={() => setIsVideoModalOpen(false)}
        song={songForVideo}
        onGenerateCover={openCoverRegen}
      />
      {/* Cover regen modal — only mounted while a song is selected for regen.
          Unmounting on close revokes blob URLs (see CoverRegenModal cleanup
          effect) so generated previews don't leak across modal opens. */}
      {songForCoverRegen && token && (
        <CoverRegenModal
          song={songForCoverRegen}
          token={token}
          onClose={() => setSongForCoverRegen(null)}
          onCoverSaved={applyCoverUpdate}
        />
      )}
      <UsernameModal
        isOpen={showUsernameModal}
        onSubmit={handleUsernameSubmit}
      />
      <SettingsModal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigateToProfile={handleNavigateToProfile}
      />

      {/* Mobile Details Modal */}
      {showMobileDetails && selectedSong && (
        <div className="fixed inset-0 z-[60] flex justify-end xl:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-in fade-in"
            onClick={() => setShowMobileDetails(false)}
          />
          <div className="relative w-full max-w-md h-full bg-zinc-50 dark:bg-suno-panel shadow-2xl animate-in slide-in-from-right duration-300 border-l border-white/10">
            <RightSidebar
              song={selectedSong}
              onClose={() => setShowMobileDetails(false)}
              onOpenVideo={() => selectedSong && openVideoGenerator(selectedSong)}
              onOpenCoverRegen={() => selectedSong && openCoverRegen(selectedSong)}
              onReuse={handleReuse}
              onSongUpdate={handleSongUpdate}
              onNavigateToProfile={handleNavigateToProfile}
              onNavigateToSong={handleNavigateToSong}
              isLiked={selectedSong ? likedSongIds.has(selectedSong.id) : false}
              onToggleLike={toggleLike}
              onDelete={handleDeleteSong}
              onPlay={playSong}
              isPlaying={isPlaying}
              currentSong={currentSong}
            />
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmDialog !== null}
        title={confirmDialog?.title ?? ''}
        message={confirmDialog?.message ?? ''}
        onConfirm={() => confirmDialog?.onConfirm()}
        onCancel={() => setConfirmDialog(null)}
      />
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AppContent />
      <SetupScreen />
    </I18nProvider>
  );
}
