// Pages not shown at start: each loads, in its own file, when it is first opened (React.lazy in App.tsx). The first screen
// (Create, the song list, the player) no longer waits for them. lazyPages.test.ts checks every loader.
import { lazy } from 'react';

export const PAGE_LOADERS = {
  LibraryView: () => import('./LibraryView').then(m => ({ default: m.LibraryView })),
  UserProfile: () => import('./UserProfile').then(m => ({ default: m.UserProfile })),
  PlaylistDetail: () => import('./PlaylistDetail').then(m => ({ default: m.PlaylistDetail })),
  SongProfile: () => import('./SongProfile').then(m => ({ default: m.SongProfile })),
  SearchPage: () => import('./SearchPage').then(m => ({ default: m.SearchPage })),
  TrainingPanel: () => import('./TrainingPanel').then(m => ({ default: m.TrainingPanel })),
  ToolsPanel: () => import('./ToolsPanel').then(m => ({ default: m.ToolsPanel })),
  NewsPage: () => import('./NewsPage').then(m => ({ default: m.NewsPage })),
  StudioPage: () => import('./StudioPage').then(m => ({ default: m.StudioPage })),
};

export const LibraryView = lazy(PAGE_LOADERS.LibraryView);
export const UserProfile = lazy(PAGE_LOADERS.UserProfile);
export const PlaylistDetail = lazy(PAGE_LOADERS.PlaylistDetail);
export const SongProfile = lazy(PAGE_LOADERS.SongProfile);
export const SearchPage = lazy(PAGE_LOADERS.SearchPage);
export const TrainingPanel = lazy(PAGE_LOADERS.TrainingPanel);
export const ToolsPanel = lazy(PAGE_LOADERS.ToolsPanel);
export const NewsPage = lazy(PAGE_LOADERS.NewsPage);
export const StudioPage = lazy(PAGE_LOADERS.StudioPage);
