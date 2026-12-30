// The library as the interface holds it: the songs, the playlists and workspaces, the liked songs, the imports, which
// workspace is open in Create and which songs each workspace holds, and their loading from the server. Moved from
// App.tsx as it was (docs/superpowers/plans/2026-12-04-app-split.md, task 5). What changes them is in useLibraryActions.
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Song, Playlist, View } from '../types';
import { songsApi, playlistsApi } from '../services/api';
import { toSong } from '../services/songMapper';
import { sortByName } from '../utils/sortByName';
import { coverSongFromImport } from './coverPrefill';
import { importsApi, type ImportedTrack } from '../services/importsApi';

/** An import (an uploaded file) as the server lists it. */
export type ReferenceTrack = ImportedTrack;

export interface LibraryDataDeps {
  token: string | null;
  isAuthenticated: boolean;
  currentView: View;
}

export function useLibraryData({ token, isAuthenticated, currentView }: LibraryDataDeps) {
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
    void refreshWorkspaceSongIds();
  }, [refreshWorkspaceSongIds]);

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

  // Load Songs Effect
  const loadSongs = useCallback(async () => {
    if (!isAuthenticated || !token) return;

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
  }, [isAuthenticated, token]);

  useEffect(() => { void loadSongs(); }, [loadSongs]);

  const loadReferenceTracks = useCallback(async () => {
    if (!isAuthenticated || !token) return;
    try {
      setReferenceTracks(await importsApi.list(token));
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
    void loadReferenceTracks();
  }, [loadReferenceTracks]);

  useEffect(() => {
    if (currentView === 'library') {
      void loadReferenceTracks();
    }
  }, [currentView, loadReferenceTracks]);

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
  // Two workspaces opened in a row: only the answer for the last one asked is shown, whatever order the answers come in.
  const requestedWorkspaceRef = useRef<string | null>(null);
  const refreshActiveWorkspaceSongIds = useCallback(async (workspaceId: string) => {
    if (!token) return;
    requestedWorkspaceRef.current = workspaceId;
    try {
      const res = await playlistsApi.getPlaylist(workspaceId, token);
      if (requestedWorkspaceRef.current !== workspaceId) return;
      setActiveWorkspaceSongIds(new Set((res.songs || []).map((s: any) => s.id)));
    } catch (e) {
      console.error('Failed to refresh active workspace songs:', e);
    }
  }, [token]);
  refreshActiveWorkspaceSongIdsRef.current = refreshActiveWorkspaceSongIds;

  /** Songs came back from the bin: with them, their hearts, playlists and workspaces. */
  const reloadLibrary = useCallback(async () => {
    if (!token) return;
    const workspaceId = activeWorkspaceIdRef.current;
    await Promise.all([
      loadSongs(), loadReferenceTracks(), refreshWorkspaceSongIds(), workspaceId ? refreshActiveWorkspaceSongIds(workspaceId) : undefined,
      playlistsApi.getMyPlaylists(token).then((res) => setPlaylists(res.playlists)).catch((e) => console.error('Failed to load playlists', e)),
    ]);
  }, [token, loadSongs, loadReferenceTracks, refreshWorkspaceSongIds, refreshActiveWorkspaceSongIds]);

  return {
    reloadLibrary, songs, setSongs, playlists, setPlaylists, regularPlaylists, workspaces, likedSongIds, setLikedSongIds,
    referenceTracks, setReferenceTracks, importedSongsForCover, activeWorkspaceFilter, setActiveWorkspaceFilter,
    activeWorkspaceIdRef, refreshWorkspaceSongIdsRef, refreshActiveWorkspaceSongIdsRef, activeWorkspaceSongIds,
    setActiveWorkspaceSongIds, songsInAnyWorkspace, refreshWorkspaceSongIds, refreshActiveWorkspaceSongIds,
    loadReferenceTracks, handleImportCreated,
  };
}
