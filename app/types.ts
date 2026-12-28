import type { GenerationParams as RequestParams } from './shared/generation-params';
export interface Song {
  id: string;
  title: string;
  lyrics: string;
  style: string;
  coverUrl: string;
  duration: string;
  createdAt: Date;
  isGenerating?: boolean;
  /** Card of a song being made: the workspace open when it was asked for (the finished song is filed there by the server). */
  workspaceId?: string;
  jobId?: string; // Active generation job ID for cancel
  queuePosition?: number; // Position in queue (undefined = actively generating, number = waiting in queue)
  progress?: number;
  stage?: string;
  generationParams?: any;
  tags: string[];
  audioUrl?: string;
  isPublic?: boolean;
  likeCount?: number;
  viewCount?: number;
  userId?: string;
  creator?: string;
  creator_avatar?: string;
  ditModel?: string;
  lmModel?: string;
  lmBackend?: string;
  openrouterModel?: string | null;
  generationTime?: number;
  lrcContent?: string;
  bpm?: number;
  keyScale?: string;
  timeSignature?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  coverUrl?: string;
  cover_url?: string;
  songIds?: string[];
  isPublic?: boolean;
  is_public?: boolean;
  user_id?: string;
  creator?: string;
  created_at?: string;
  song_count?: number;
  songs?: any[];
  // 'playlist' (defaut) ou 'workspace' — separation introduite pour
  // distinguer les Espaces de travail des vraies Playlists, qui partageaient
  // auparavant les memes donnees (voir migration_playlists_kind.sql).
  // Absent sur les lignes anterieures a la migration : toujours traiter
  // une valeur manquante comme 'playlist', jamais comme 'workspace'.
  kind?: 'playlist' | 'workspace';
}

/** What the panel hands over: the request's own fields (shared with the server), and the card that waits for the song. */
export interface GenerationParams extends RequestParams {
  /** Placeholder card made at the click: promoted into the running song instead of adding a second one. Not sent. */
  _tempId?: string;
}

export interface PlayerState {
  currentSong: Song | null;
  isPlaying: boolean;
  progress: number;
  volume: number;
}

export interface User {
  id: string;
  username: string;
  createdAt: Date;
  isAdmin?: boolean;
  avatar_url?: string;
  banner_url?: string;
}

export interface UserProfile {
  user: User;
  publicSongs: Song[];
  publicPlaylists: Playlist[];
  stats: {
    totalSongs: number;
    totalLikes: number;
  };
}

// Simplified views for ACE-Step UI
export type View = 'create' | 'library' | 'training' | 'tools' | 'profile' | 'song' | 'playlist' | 'search' | 'news' | 'studio';
