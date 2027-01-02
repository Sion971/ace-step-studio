import { totalGenerationSlots } from './services/jobCount';
import React, { useState, useEffect, useRef, Suspense } from 'react';
// Pages not shown at start load when first opened (components/lazyPages.ts).
import { LibraryView, UserProfile, PlaylistDetail, SongProfile, SearchPage, TrainingPanel, ToolsPanel, NewsPage, StudioPage } from './components/lazyPages';
// Windows opened on demand load when first opened too (components/lazyModals.tsx).
import { VideoGeneratorModal, CoverRegenModal, SettingsModal, ModalSlot, useOpenedOnce } from './components/lazyModals';

import { Sidebar } from './components/Sidebar';
import { CreatePanel } from './components/CreatePanel';
import type { AudioModeId } from './components/audioModes';
import { SongList } from './components/SongList';
import { RightSidebar } from './components/RightSidebar';
import { useAudioPlayer } from './components/useAudioPlayer';
import { useGenerationJobs } from './components/useGenerationJobs';
import { useAppNavigation } from './components/useAppNavigation';
import { useLibraryData } from './components/useLibraryData';
import { useLibraryActions } from './components/useLibraryActions';
import { useStudioLinks } from './components/useStudioLinks';
import { usePlaylistModals } from './components/usePlaylistModals';
import { Player } from './components/Player';
import { CreatePlaylistModal, AddToPlaylistModal } from './components/PlaylistModals';
import { UsernameModal } from './components/UsernameModal';
import { StarInvite } from './components/StarInvite';
import { Song } from './types';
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
import { generateApi, songsApi } from './services/api';
import { toSong } from './services/songMapper';
import { useAuth } from './context/AuthContext';
import { useResponsive } from './context/ResponsiveContext';
import { I18nProvider, useI18n } from './context/I18nContext';
import { SetupScreen } from './components/SetupScreen';
import { List, Menu } from 'lucide-react';
import { Toast, ToastType } from './components/Toast';
import { ConfirmDialog } from './components/ConfirmDialog';
import { PageErrorBoundary } from './components/PageErrorBoundary';


import { coverMetaFromSong, coverSongFromImport, type CoverMeta } from './components/coverPrefill';
import type { UploadTrackLike } from './services/uploadSong';
import { melodySelection, SING_MELODY_EVENT, type MelodyTrack } from './components/singMelody';
import { useDownloadFailures } from './components/useDownloadFailures';
function AppContent() {
  // i18n
  const { t } = useI18n();

  // Responsive
  const { isMobile } = useResponsive();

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



  // Selection State
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);


  // UI State
  const [showRightSidebar, setShowRightSidebar] = useState(false);
  // Sur quel onglet LibraryView doit s'ouvrir au prochain rendu — permet a
  // App.tsx de "viser" un onglet precis avant de naviguer vers 'library'
  // (ex: revenir sur "Espaces de travail" plutot que retomber sur "Tous").
  // LibraryView est demonte/remonte a chaque changement de currentView (le
  // switch/case ne fait pas que masquer/afficher), donc initialiser son
  // useState local depuis cette prop fonctionne de facon fiable.
  const [libraryInitialTab, setLibraryInitialTab] = useState<'all' | 'workspaces' | 'playlists' | 'liked' | 'uploads' | 'trash'>('all');
  const [showLeftSidebar, setShowLeftSidebar] = useState(() => window.innerWidth >= 1024); // open, it covers a phone and leaves no room on a tablet
  // A window made narrow: the menu, open until then beside the page, would cover it.
  useEffect(() => { if (isMobile) setShowLeftSidebar(false); }, [isMobile]);
  const [pendingAudioSelection, setPendingAudioSelection] = useState<{ target: 'reference' | 'source'; url: string; title?: string; mode?: AudioModeId; meta?: CoverMeta } | null>(null);

  // Mobile UI Toggle
  const [mobileShowList, setMobileShowList] = useState(false);

  // Which page shows, and the address bar (components/useAppNavigation.ts).
  const {
    currentView, setCurrentView, studioOpened, viewingUsername, viewingSongId, viewingPlaylistId,
    handleNavigateToProfile, handleBackFromProfile, handleNavigateToSong, handleBackFromSong, handleNavigateToPlaylist,
    handleBackFromPlaylist,
  } = useAppNavigation({ user, authLoading, setMobileShowList, setLibraryInitialTab });

  // The library and its loading (components/useLibraryData.ts).
  const {
    songs, setSongs, setPlaylists, regularPlaylists, workspaces, likedSongIds, setLikedSongIds, referenceTracks,
    setReferenceTracks, importedSongsForCover, activeWorkspaceFilter, setActiveWorkspaceFilter, activeWorkspaceIdRef,
    refreshWorkspaceSongIdsRef, refreshActiveWorkspaceSongIdsRef, activeWorkspaceSongIds, setActiveWorkspaceSongIds,
    songsInAnyWorkspace, refreshWorkspaceSongIds, refreshActiveWorkspaceSongIds, loadReferenceTracks,
    handleImportCreated,
    reloadLibrary,
  } = useLibraryData({ token, isAuthenticated, currentView });


  // Video Modal
  const [isVideoModalOpen, setIsVideoModalOpen] = useState(false);
  const videoModalOpened = useOpenedOnce(isVideoModalOpen);
  const [songForVideo, setSongForVideo] = useState<Song | null>(null);

  // Cover regen modal — manual AI / upload entry from SongList row
  // and RightSidebar. Updates songs.cover_url via /api/songs/:id/regen-cover.
  const [songForCoverRegen, setSongForCoverRegen] = useState<Song | null>(null);

  // Settings Modal
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const settingsModalOpened = useOpenedOnce(showSettingsModal);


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

  const showToast = (message: string, type: ToastType = 'success') => {
    setToast({ message, type, isVisible: true });
  };

  const closeToast = () => {
    setToast(prev => ({ ...prev, isVisible: false }));
  };

  useDownloadFailures(showToast, t);

  // The player (components/useAudioPlayer.ts).
  const {
    currentSong, setCurrentSong, isPlaying, setIsPlaying, currentTime, duration, volume, setVolume, playbackRate,
    setPlaybackRate, isShuffle, setIsShuffle, repeatMode, setRepeatMode, setPlayQueue, playSong, togglePlay, playNext,
    playPrevious, handleSeek, audioRef,
  } = useAudioPlayer({ songs, setSongs, selectedSong, setSelectedSong, setShowRightSidebar, token, showToast, t });

  // Show username modal if not authenticated and not loading
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      setShowUsernameModal(true);
    }
  }, [authLoading, isAuthenticated]);


  // Keep selectedSongRef in sync for use in callbacks without stale closures
  useEffect(() => { selectedSongRef.current = selectedSong; }, [selectedSong]);


  const handleShowDetails = (song: Song) => {
    setSelectedSong(song);
    setShowMobileDetails(true);
  };

  // Reuse Handler
  /** The Create form, from any page. The address follows: left on /song/<id>, a reload went back there. */
  const openCreate = () => {
    if (currentView !== 'create') window.history.pushState({}, '', '/create');
    setCurrentView('create');
    setMobileShowList(false);
  };

  const handleReuse = (song: Song) => {
    setReuseData({ song, timestamp: Date.now() });
    openCreate();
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






  // What changes the library: reloading the list, liking, deleting, the workspaces, a new cover
  // (components/useLibraryActions.ts).
  const {
    refreshSongsList, toggleLike, handleDeleteSong, handleDeleteSongs, handleDeleteReferenceTrack, forgetSongs,
    handleSelectWorkspace, handleBackToWorkspaces, handleClearWorkspaceFilter, handleRenameWorkspace, handleDeleteWorkspace,
    handlePlaylistDeleted, applyCoverUpdate,
  } = useLibraryActions({
    token, t, songs, setSongs, likedSongIds, setLikedSongIds, setPlaylists, setReferenceTracks, selectedSong,
    setSelectedSong, selectedSongRef, currentSong, setCurrentSong, setIsPlaying, setPlayQueue, audioRef,
    activeWorkspaceFilter, setActiveWorkspaceFilter, setActiveWorkspaceSongIds, refreshWorkspaceSongIds,
    refreshActiveWorkspaceSongIds, setCurrentView, setLibraryInitialTab, setMobileShowList, setSongForVideo,
    setConfirmDialog, showToast,
    // The page of a song that is no longer there closes.
    onSongsDeleted: (ids) => { if (currentView === 'song' && viewingSongId && ids.includes(viewingSongId)) handleBackFromSong(); },
  });

  // The generations (components/useGenerationJobs.ts).
  const {
    isGenerating, activeJobCount, pendingClickCount, handleGenerate, cancelGeneration, resetSingleJob, resetGeneration,
    waitForJobsToDrain, incrementPendingClicks, decrementPendingClicks, registerPreflightAbort,
    unregisterPreflightAbort, createTempSongForClick, updateTempSongForClick, removeTempSongForClick,
  } = useGenerationJobs({
    token, isAuthenticated, user, t, setSongs, setSelectedSong, setShowRightSidebar, setShowUsernameModal, setCurrentView,
    setMobileShowList, showToast, refreshSongsList, activeWorkspaceIdRef, refreshWorkspaceSongIdsRef,
    refreshActiveWorkspaceSongIdsRef,
  });

  // The Studio tab's links to the rest of the app (components/useStudioLinks.ts).
  const { studioIncoming, setStudioIncoming, loadStudioWorkspaceSongs, generateStudioInstrument, exportStudioMix, studioProjects } =
    useStudioLinks({ token, refreshSongsList, setCurrentView });

  // The windows to file songs in a playlist or a workspace (components/usePlaylistModals.ts).
  const {
    isCreatePlaylistModalOpen, setIsCreatePlaylistModalOpen, creatingPlaylistKind, setCreatingPlaylistKind,
    addingToKind, isAddToPlaylistModalOpen, setIsAddToPlaylistModalOpen, setSongToAddToPlaylist, createPlaylist,
    openAddToPlaylistModal, openAddToWorkspaceModal, addSongToPlaylist,
  } = usePlaylistModals({
    token, t, showToast, setPlaylists, activeWorkspaceFilter, refreshWorkspaceSongIds, refreshActiveWorkspaceSongIds,
  });



  const handleUseAsReference = (song: Song) => {
    if (!song.audioUrl) return;
    // Meme correctif que handleCoverSong ci-dessous : mode explicite plutot
    // que de deriver taskType du mode deja actif au moment du clic.
    setPendingAudioSelection({ target: 'reference', url: song.audioUrl, title: song.title, mode: 'inspiration' });
    openCreate();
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
    openCreate();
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


  // "Sing this melody" in the piano roll: the guide it imported is listed (filed in the workspace open) and opened in
  // Create as the source of a melody cover. The listener reads the latest functions through a ref, so it is added once.
  const singMelodyRef = useRef<(track: MelodyTrack) => void>(() => {});
  singMelodyRef.current = (track: MelodyTrack) => {
    void handleImportCreated(track.id);
    setPendingAudioSelection(melodySelection(track));
    setCurrentView('create');
    setMobileShowList(false);
  };
  useEffect(() => {
    const onSing = (e: Event) => singMelodyRef.current((e as CustomEvent<MelodyTrack>).detail);
    window.addEventListener(SING_MELODY_EVENT, onSing);
    return () => window.removeEventListener(SING_MELODY_EVENT, onSing);
  }, []);

  const pausePlayer = () => {
    if (!isPlaying) return;
    setIsPlaying(false);
    audioRef.current?.pause();
  };

  const openVideoGenerator = (song: Song) => {
    pausePlayer();
    setSongForVideo(song);
    setIsVideoModalOpen(true);
  };

  const openCoverRegen = (song: Song) => {
    // Don't pause playback here — cover regen is non-destructive and the
    // modal is small enough that the user may want to keep listening.
    setSongForCoverRegen(song);
  };

  // Handle username setup
  const handleUsernameSubmit = async (username: string) => {
    await setupUser(username);
    setShowUsernameModal(false);
  };

  // The player shows the selected song until one is played: its buttons and its menu act on the song it shows.
  const playerSong = currentSong || selectedSong;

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
            onDeleteWorkspace={handleDeleteWorkspace}
            onAddToPlaylist={openAddToPlaylistModal}
            onAddToWorkspace={openAddToWorkspaceModal}
            onCoverSong={handleCoverSong}
            onUseAsReference={handleUseAsReference}
            onOpenVideo={openVideoGenerator}
            onReusePrompt={handleReuse}
            onDeleteSong={handleDeleteSong}
            onDeleteReferenceTrack={handleDeleteReferenceTrack}
            onSongsRestored={() => void reloadLibrary()}
            player={{ isPlaying, volume, pause: pausePlayer }}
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
            onOpenVideo={openVideoGenerator}
            onReusePrompt={handleReuse}
            onUseAsReference={handleUseAsReference}
            onCoverSong={handleCoverSong}
            onAddToPlaylist={openAddToPlaylistModal}
            onAddToWorkspace={openAddToWorkspaceModal}
            onDelete={handleDeleteSong}
          />
        );

      case 'search':
        return (
          <SearchPage
            onPlaySong={playSong}
            currentSong={currentSong}
            isPlaying={isPlaying}
            onNavigateToProfile={handleNavigateToProfile}
            onNavigateToPlaylist={handleNavigateToPlaylist}
          />
        );

      case 'training':
        return <TrainingPanel />;

      case 'tools':
        return <ToolsPanel songs={user ? songs.filter(s => s.userId === user.id) : []} tracks={referenceTracks} onImported={loadReferenceTracks} />;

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
                md:block flex-shrink-0 md:max-lg:max-w-[50%] h-full bg-zinc-50 dark:bg-suno-panel relative z-10 transition-colors duration-300 md:rounded-[20px] md:overflow-hidden md:ring-1 ring-zinc-300/70 dark:ring-white/[0.07]
              `}
              style={{ width: window.innerWidth >= 768 ? leftPanel.width : undefined }}
            >
              <CreatePanel
                onReferenceTracksChanged={(deletedId) => { if (deletedId) forgetSongs([`upload_${deletedId}`]); void loadReferenceTracks(); }}
                onImportCreated={handleImportCreated}
                onGenerate={handleGenerate}
                isGenerating={isGenerating}
                activeJobCount={totalGenerationSlots(activeJobCount, pendingClickCount)}
                initialData={reuseData}
                onInitialDataApplied={() => setReuseData(null)}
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
                  void refreshWorkspaceSongIds();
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
                // « Tout annuler » arrete aussi la generation en cours sur le GPU (reset).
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
                  onUseAsReference={handleUseAsReference}
                  onCoverSong={handleCoverSong}
                  onAddToPlaylist={openAddToPlaylistModal}
                  onAddToWorkspace={openAddToWorkspaceModal}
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
      {/* On a phone the closed menu takes no room: it opens from this bar. */}
      <div className="md:hidden flex items-center gap-2 h-11 px-2 flex-shrink-0 border-b border-zinc-200 dark:border-white/5" data-testid="phone-bar">
        <button
          onClick={() => setShowLeftSidebar(true)}
          aria-label={t('expandSidebar')}
          aria-expanded={showLeftSidebar}
          className="w-10 h-10 rounded-lg flex items-center justify-center text-zinc-600 dark:text-zinc-300"
        >
          <Menu size={20} />
        </button>
        <span className="text-sm font-bold">ACE-Step Studio</span>
      </div>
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
            } else if (v === 'training') {
              window.history.pushState({}, '', '/training');
            } else if (v === 'tools') {
              window.history.pushState({}, '', '/tools');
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
          {/* A page that cannot load (components/PageErrorBoundary.tsx) shows a message here; the rest of the app stays. */}
          <PageErrorBoundary resetKey={currentView}>
            <Suspense fallback={<div className="flex-1" data-testid="page-loading" />}>
              {renderContent()}
            </Suspense>
          </PageErrorBoundary>
          {(studioOpened || currentView === 'studio') && (
            <div className={currentView === 'studio' ? 'contents' : 'hidden'} data-testid="studio-host">
              <PageErrorBoundary resetKey="studio">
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
              </PageErrorBoundary>
            </div>
          )}
        </main>
      </div>

      {playerSong && <Player
        currentSong={playerSong}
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
        isShuffle={isShuffle}
        onToggleShuffle={() => setIsShuffle(!isShuffle)}
        repeatMode={repeatMode}
        onToggleRepeat={() => setRepeatMode(prev => prev === 'none' ? 'all' : prev === 'all' ? 'one' : 'none')}
        isLiked={likedSongIds.has(playerSong.id)}
        onToggleLike={() => toggleLike(playerSong.id)}
        onNavigateToSong={handleNavigateToSong}
        onOpenVideo={() => openVideoGenerator(playerSong)}
        onReusePrompt={() => handleReuse(playerSong)}
        onUseAsReference={() => handleUseAsReference(playerSong)}
        onCoverSong={() => handleCoverSong(playerSong)}
        onAddToPlaylist={() => openAddToPlaylistModal(playerSong)}
        onAddToWorkspace={() => openAddToWorkspaceModal(playerSong)}
        onDelete={() => handleDeleteSong(playerSong)}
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
      {user && <StarInvite songCount={songs.filter(s => s.userId === user.id && s.audioUrl && !s.isGenerating).length} />}
      <Toast
        message={toast.message}
        type={toast.type}
        isVisible={toast.isVisible}
        onClose={closeToast}
        duration={toast.type === 'error' ? 8000 : 3000}
      />
      {/* Mounted at its first opening, then kept: it remembers its settings from one opening to the next. */}
      {videoModalOpened && (
        <ModalSlot>
          <VideoGeneratorModal
            isOpen={isVideoModalOpen}
            onClose={() => setIsVideoModalOpen(false)}
            song={songForVideo}
            onGenerateCover={openCoverRegen}
          />
        </ModalSlot>
      )}
      {/* Cover regen modal — only mounted while a song is selected for regen.
          Unmounting on close revokes blob URLs (see CoverRegenModal cleanup
          effect) so generated previews don't leak across modal opens. */}
      {songForCoverRegen && token && (
        <ModalSlot>
          <CoverRegenModal
            song={songForCoverRegen}
            token={token}
            onClose={() => setSongForCoverRegen(null)}
            onCoverSaved={applyCoverUpdate}
          />
        </ModalSlot>
      )}
      <UsernameModal
        isOpen={showUsernameModal}
        onSubmit={handleUsernameSubmit}
      />
      {settingsModalOpened && (
        <ModalSlot>
          <SettingsModal
            isOpen={showSettingsModal}
            onClose={() => setShowSettingsModal(false)}
            theme={theme}
            onToggleTheme={toggleTheme}
            onNavigateToProfile={handleNavigateToProfile}
          />
        </ModalSlot>
      )}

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
              onUseAsReference={handleUseAsReference}
              onCoverSong={handleCoverSong}
              onAddToPlaylist={openAddToPlaylistModal}
              onAddToWorkspace={openAddToWorkspaceModal}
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
