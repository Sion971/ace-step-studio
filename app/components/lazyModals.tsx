// Windows opened on demand: each loads, in its own file, when it is first opened, so the first screen (Create, the song
// list, the player) does not wait for them. lazyModals.test.tsx checks every loader and that no file imports one directly.
import React, { lazy, Suspense, useState } from 'react';
import { retryOnce } from './lazyPages';

export const MODAL_LOADERS = {
  VideoGeneratorModal: retryOnce(() => import('./VideoGeneratorModal').then(m => ({ default: m.VideoGeneratorModal }))),
  CoverRegenModal: retryOnce(() => import('./CoverRegenModal').then(m => ({ default: m.CoverRegenModal }))),
  SettingsModal: retryOnce(() => import('./SettingsModal').then(m => ({ default: m.SettingsModal }))),
  AudioLibraryModal: retryOnce(() => import('./AudioLibraryModal').then(m => ({ default: m.AudioLibraryModal }))),
  AudioAnalysisDialog: retryOnce(() => import('./AudioAnalysisDialog').then(m => ({ default: m.AudioAnalysisDialog }))),
  StemSeparationModal: retryOnce(() => import('./StemSeparationModal').then(m => ({ default: m.StemSeparationModal }))),
  LoudnessNormalizationModal: retryOnce(() => import('./LoudnessNormalizationModal').then(m => ({ default: m.LoudnessNormalizationModal }))),
  ShareModal: retryOnce(() => import('./ShareModal').then(m => ({ default: m.ShareModal }))),
  LoraCatalogModal: retryOnce(() => import('./LoraCatalogModal').then(m => ({ default: m.LoraCatalogModal }))),
};

export const VideoGeneratorModal = lazy(MODAL_LOADERS.VideoGeneratorModal);
export const CoverRegenModal = lazy(MODAL_LOADERS.CoverRegenModal);
export const SettingsModal = lazy(MODAL_LOADERS.SettingsModal);
export const AudioLibraryModal = lazy(MODAL_LOADERS.AudioLibraryModal);
export const AudioAnalysisDialog = lazy(MODAL_LOADERS.AudioAnalysisDialog);
export const StemSeparationModal = lazy(MODAL_LOADERS.StemSeparationModal);
export const LoudnessNormalizationModal = lazy(MODAL_LOADERS.LoudnessNormalizationModal);
export const ShareModal = lazy(MODAL_LOADERS.ShareModal);
export const LoraCatalogModal = lazy(MODAL_LOADERS.LoraCatalogModal);

/**
 * True from the first time `open` is true. A window that was always mounted (its settings kept between two openings, like
 * the video window) is mounted at its first opening and then stays, so it keeps them as before; until then, its file is
 * not loaded.
 */
export function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}

/** Shows nothing when a window's file cannot be loaded (after its retry), instead of taking the page down with it. */
class ModalLoadBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error('[lazyModals] a window could not be loaded:', error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Where a lazily loaded window goes: nothing while its file loads, nothing if it cannot load. */
export const ModalSlot: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ModalLoadBoundary>
    <Suspense fallback={null}>{children}</Suspense>
  </ModalLoadBoundary>
);
