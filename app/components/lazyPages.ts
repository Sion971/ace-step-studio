// Pages not shown at start: each loads, in its own file, when it is first opened (React.lazy in App.tsx). The first screen
// (Create, the song list, the player) no longer waits for them. lazyPages.test.ts checks every loader.
import { lazy } from 'react';

/**
 * A page's file asked once more after a short wait when the first load fails (the server restarting). React.lazy keeps
 * a failed load for the life of the tab, so without this a page that failed once showed its error each time it was
 * opened, until the tab was reloaded. A second failure goes on to the page's error message (PageErrorBoundary).
 */
export function retryOnce<T>(load: () => Promise<T>, delayMs = 1000): () => Promise<T> {
  return () => load().catch(() => new Promise<void>(resolve => setTimeout(resolve, delayMs)).then(load));
}

export const PAGE_LOADERS = {
  LibraryView: retryOnce(() => import('./LibraryView').then(m => ({ default: m.LibraryView }))),
  UserProfile: retryOnce(() => import('./UserProfile').then(m => ({ default: m.UserProfile }))),
  PlaylistDetail: retryOnce(() => import('./PlaylistDetail').then(m => ({ default: m.PlaylistDetail }))),
  SongProfile: retryOnce(() => import('./SongProfile').then(m => ({ default: m.SongProfile }))),
  SearchPage: retryOnce(() => import('./SearchPage').then(m => ({ default: m.SearchPage }))),
  TrainingPanel: retryOnce(() => import('./TrainingPanel').then(m => ({ default: m.TrainingPanel }))),
  ToolsPanel: retryOnce(() => import('./ToolsPanel').then(m => ({ default: m.ToolsPanel }))),
  NewsPage: retryOnce(() => import('./NewsPage').then(m => ({ default: m.NewsPage }))),
  StudioPage: retryOnce(() => import('./StudioPage').then(m => ({ default: m.StudioPage }))),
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
