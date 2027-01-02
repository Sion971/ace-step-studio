// What changes the library: reloading the song list (and the copies the player and the details panel hold), liking,
// deleting songs and imports (with a confirmation), the workspace open in Create (open, leave, rename), a playlist deleted
// elsewhere, and a new cover. Moved from App.tsx as it was (docs/superpowers/plans/2026-12-04-app-split.md, task 5).
// It comes after the player, whose song it clears when that song is deleted.
import React, { useCallback } from 'react';
import { Song, Playlist, View } from '../types';
import { songsApi, playlistsApi } from '../services/api';
import { RequestError } from '../services/request';
import { librarySongs } from '../services/librarySongs';
import { isImport } from '../services/uploadSong';
import { withFreshCover } from '../utils/freshCover';
import type { ToastType } from './Toast';
import type { TranslationKey } from '../i18n/translations';
import type { ReferenceTrack } from './useLibraryData';
import type { LibraryTab } from './useAppNavigation';
import { importsApi } from '../services/importsApi';

type SetState<T> = React.Dispatch<React.SetStateAction<T>>;

export interface ConfirmDialogState {
  title: string;
  message: string;
  onConfirm: () => void;
}

export interface LibraryActionsDeps {
  token: string | null;
  t: (key: TranslationKey) => string;
  songs: Song[];
  setSongs: SetState<Song[]>;
  likedSongIds: Set<string>;
  setLikedSongIds: SetState<Set<string>>;
  setPlaylists: SetState<Playlist[]>;
  setReferenceTracks: SetState<ReferenceTrack[]>;
  selectedSong: Song | null;
  setSelectedSong: SetState<Song | null>;
  selectedSongRef: React.MutableRefObject<Song | null>;
  currentSong: Song | null;
  setCurrentSong: SetState<Song | null>;
  setIsPlaying: SetState<boolean>;
  setPlayQueue: SetState<Song[]>;
  audioRef: React.MutableRefObject<HTMLAudioElement | null>;
  activeWorkspaceFilter: Playlist | null;
  setActiveWorkspaceFilter: SetState<Playlist | null>;
  setActiveWorkspaceSongIds: SetState<Set<string> | null>;
  refreshWorkspaceSongIds: () => Promise<void>;
  refreshActiveWorkspaceSongIds: (workspaceId: string) => Promise<void>;
  setCurrentView: (view: View) => void;
  setLibraryInitialTab: (tab: LibraryTab) => void;
  setMobileShowList: (show: boolean) => void;
  setSongForVideo: SetState<Song | null>;
  setConfirmDialog: SetState<ConfirmDialogState | null>;
  showToast: (message: string, type?: ToastType) => void;
  onSongsDeleted?: (ids: string[]) => void;
}

export function useLibraryActions({
  token, t, setSongs, likedSongIds, setLikedSongIds, setPlaylists, setReferenceTracks, selectedSong,
  setSelectedSong, selectedSongRef, currentSong, setCurrentSong, setIsPlaying, setPlayQueue, audioRef,
  activeWorkspaceFilter, setActiveWorkspaceFilter, setActiveWorkspaceSongIds, refreshWorkspaceSongIds,
  refreshActiveWorkspaceSongIds, setCurrentView, setLibraryInitialTab, setMobileShowList, setSongForVideo,
  setConfirmDialog, showToast, onSongsDeleted,
}: LibraryActionsDeps) {
  // Refresh songs list (called when any job completes successfully)
  // True once the list has been read; false when it could not be (the caller may try again).
  const refreshSongsList = useCallback(async (): Promise<boolean> => {
    if (!token) return false;
    try {
      const { songs: loadedSongs, mine } = await librarySongs(token);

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
      // An import is not in this list, and stays (it used to be replaced by the song just made).
      if (current?.isGenerating || (current && !isImport(current.id) && !loadedSongs.some(s => s.id === current.id))) {
        setSelectedSong(mine[0] ?? null);
      }
      return true;
    } catch (error) {
      console.error('Failed to refresh songs:', error);
      return false;
    }
  }, [token, selectedSongRef, setCurrentSong, setSelectedSong, setSongs]);

  const toggleLike = async (songId: string) => {
    // A song being made is not known to the server yet (cards of useGenerationJobs.ts), and an import has no heart.
    if (!token || /^(temp|job)_/.test(songId) || isImport(songId)) return;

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
      // Revert on error: the heart and the like count, in the list and in the details.
      setLikedSongIds(prev => {
        const next = new Set(prev);
        if (isLiked) next.add(songId);
        else next.delete(songId);
        return next;
      });
      const undo = (s: Song) => ({ ...s, likeCount: Math.max(0, (s.likeCount || 0) + (isLiked ? 1 : -1)) });
      setSongs(prev => prev.map(s => s.id === songId ? undo(s) : s));
      setSelectedSong(prev => prev?.id === songId ? undo(prev) : prev);
    }
  };

  /** Songs or imports that are no longer there leave the right panel, the player and its queue. */
  const forgetSongs = (ids: string[]) => {
    if (selectedSong && ids.includes(selectedSong.id)) setSelectedSong(null);
    if (currentSong && ids.includes(currentSong.id)) {
      setCurrentSong(null);
      setIsPlaying(false);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
    }
    setPlayQueue(prev => prev.filter(s => !ids.includes(s.id)));
    onSongsDeleted?.(ids);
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

          forgetSongs(succeeded);
        }

        if (failed.length > 0) {
          showToast(t('songsDeletedPartial').replace('{succeeded}', String(succeeded.length)).replace('{total}', String(songsToDelete.length)), 'error');
        } else if (isSingle) {
          showToast(t('songTrashed'));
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
          await importsApi.remove(trackId, token);
          setReferenceTracks(prev => prev.filter(track => track.id !== trackId));
          forgetSongs([`upload_${trackId}`]);
          showToast(t('songTrashed'));
        } catch (error) {
          console.error('Failed to delete upload:', error);
          showToast(t('failedToDeleteSong'), 'error');
        }
      },
    });
  };

  const handleSelectWorkspace = async (workspace: Playlist) => {
    setActiveWorkspaceFilter(workspace);
    setActiveWorkspaceSongIds(null); // vide pendant le chargement
    setCurrentView('create');
    setMobileShowList(false);
    void refreshActiveWorkspaceSongIds(workspace.id);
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

  /** An empty one only: the server refuses the others. */
  const handleDeleteWorkspace = (workspace: Playlist) => {
    if (!token) return;
    setConfirmDialog({
      title: t('deleteWorkspace'),
      message: t('deleteWorkspaceConfirm').replace('{name}', workspace.name),
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await playlistsApi.delete(workspace.id, token);
          if (activeWorkspaceFilter?.id === workspace.id) handleClearWorkspaceFilter();
          handlePlaylistDeleted(workspace.id);
        } catch (error) {
          console.error('Failed to delete workspace:', error);
          const isHeld = error instanceof RequestError && error.code === 'workspace_not_empty';
          showToast(t(isHeld ? 'workspaceNotEmpty' : 'failedToDeleteWorkspace'), 'error');
        }
      },
    });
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
    void refreshWorkspaceSongIds();
  };

  // Apply the new cover URL to local state without a full /api/songs reload
  // (the backend already wrote songs.cover_url; we just need the UI to
  // reflect it). Cache-bust by appending a timestamp so <img> re-fetches.
  const applyCoverUpdate = useCallback((songId: string, coverUrl: string) => {
    const bust = `${coverUrl}${coverUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
    setSongs(prev => prev.map(s => s.id === songId ? { ...s, coverUrl: bust } : s));
    setSelectedSong(prev => prev?.id === songId ? { ...prev, coverUrl: bust } : prev);
    setCurrentSong(prev => prev?.id === songId ? { ...prev, coverUrl: bust } : prev);
    setSongForVideo(prev => prev?.id === songId ? { ...prev, coverUrl: bust } : prev);
    // An import's cover: the library list draws imports from the reference tracks.
    if (songId.startsWith('upload_')) {
      const trackId = songId.slice('upload_'.length);
      setReferenceTracks(prev => prev.map(t => t.id === trackId ? { ...t, cover_url: bust } : t));
    }
  }, [setCurrentSong, setReferenceTracks, setSelectedSong, setSongForVideo, setSongs]);

  return {
    refreshSongsList, toggleLike, handleDeleteSong, handleDeleteSongs, handleDeleteReferenceTrack, forgetSongs, handleSelectWorkspace,
    handleBackToWorkspaces, handleClearWorkspaceFilter, handleRenameWorkspace, handleDeleteWorkspace, handlePlaylistDeleted, applyCoverUpdate,
  };
}
