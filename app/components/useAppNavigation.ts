// Which page shows, and the address bar: the page and what it shows (a profile, a song, a playlist), the address read
// at start and on the browser's back and forward, the opening on the profile, and the moves between pages. Moved from
// App.tsx as it was (docs/superpowers/plans/2026-12-04-app-split.md, task 4).
import { useState, useEffect, useRef } from 'react';
import { View } from '../types';

// Vue affichée au lancement, quand aucune route n'est demandée.
// `true` : le profil de l'utilisateur. `false` : le panneau Créer.
export const OPEN_ON_PROFILE = true;

export type LibraryTab = 'all' | 'workspaces' | 'playlists' | 'liked' | 'uploads' | 'trash';

export interface AppNavigationDeps {
  user: { username?: string } | null;
  authLoading: boolean;
  setMobileShowList: (show: boolean) => void;
  setLibraryInitialTab: (tab: LibraryTab) => void;
}

export function useAppNavigation({ user, authLoading, setMobileShowList, setLibraryInitialTab }: AppNavigationDeps) {
  // Navigation State - default to create view
  const [currentView, setCurrentView] = useState<View>('create');
  // The Studio, once opened, stays alive behind the other pages: its editor lives in a frame, and leaving the page would empty it.
  const [studioOpened, setStudioOpened] = useState(false);
  useEffect(() => { if (currentView === 'studio') setStudioOpened(true); }, [currentView]);

  // Profile View
  const [viewingUsername, setViewingUsername] = useState<string | null>(null);

  // Song View
  const [viewingSongId, setViewingSongId] = useState<string | null>(null);

  // Playlist View
  const [viewingPlaylistId, setViewingPlaylistId] = useState<string | null>(null);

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

  const handleNavigateToPlaylist = (playlistId: string) => {
    setViewingPlaylistId(playlistId);
    setCurrentView('playlist');
    window.history.pushState({}, '', `/playlist/${playlistId}`);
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
      } else if (path === '/training') {
        setCurrentView('training');
      } else if (path === '/tools') {
        setCurrentView('tools');
      }
    };

    handleUrlChange();

    window.addEventListener('popstate', handleUrlChange);
    return () => window.removeEventListener('popstate', handleUrlChange);
  }, [setMobileShowList]);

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

  return {
    currentView, setCurrentView, studioOpened, viewingUsername, viewingSongId, viewingPlaylistId,
    handleNavigateToProfile, handleBackFromProfile, handleNavigateToSong, handleBackFromSong,
    handleNavigateToPlaylist, handleBackFromPlaylist,
  };
}
