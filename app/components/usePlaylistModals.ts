// The two windows to file songs: "New playlist / workspace" and "Add to a playlist / workspace" (one window each serves
// both kinds), what they hold open, and what they do on the server. Moved from App.tsx as it was
// (docs/superpowers/plans/2026-12-04-app-split.md, task 6).
import React, { useState } from 'react';
import { Song, Playlist } from '../types';
import { playlistsApi } from '../services/api';
import type { ToastType } from './Toast';
import type { TranslationKey } from '../i18n/translations';

export interface PlaylistModalsDeps {
  token: string | null;
  t: (key: TranslationKey) => string;
  showToast: (message: string, type?: ToastType) => void;
  setPlaylists: React.Dispatch<React.SetStateAction<Playlist[]>>;
  activeWorkspaceFilter: Playlist | null;
  refreshWorkspaceSongIds: () => Promise<void>;
  refreshActiveWorkspaceSongIds: (workspaceId: string) => Promise<void>;
}

export function usePlaylistModals({
  token, t, showToast, setPlaylists, activeWorkspaceFilter, refreshWorkspaceSongIds, refreshActiveWorkspaceSongIds,
}: PlaylistModalsDeps) {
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
          void refreshWorkspaceSongIds();
          if (activeWorkspaceFilter) {
            void refreshActiveWorkspaceSongIds(activeWorkspaceFilter.id);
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
        void refreshWorkspaceSongIds();
        // Si on est DEJA a l'interieur d'un espace au moment du
        // deplacement (activeWorkspaceFilter non nul), son contenu affiche
        // peut avoir change — soit le morceau vient d'en partir, soit (cas
        // rare) on l'a re-ajoute au meme espace. Toujours sur, jamais nuisible.
        if (activeWorkspaceFilter) {
          void refreshActiveWorkspaceSongIds(activeWorkspaceFilter.id);
        }
      }
    } catch (error) {
      console.error('Add song error:', error);
      showToast(t('failedToAddSong'), 'error');
    }
  };

  return {
    isCreatePlaylistModalOpen, setIsCreatePlaylistModalOpen, creatingPlaylistKind, setCreatingPlaylistKind,
    addingToKind, isAddToPlaylistModalOpen, setIsAddToPlaylistModalOpen, setSongToAddToPlaylist, createPlaylist,
    openAddToPlaylistModal, openAddToWorkspaceModal, addSongToPlaylist,
  };
}
