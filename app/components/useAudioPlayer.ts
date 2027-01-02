// The audio player of the Studio: the audio element, the queue, what plays and how (volume, speed, shuffle, repeat),
// next/previous, the space bar. Moved from App.tsx as it was (docs/superpowers/plans/2026-12-04-app-split.md, task 2).
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Song } from '../types';
import { songsApi } from '../services/api';
import { isImport } from '../services/uploadSong';
import type { ToastType } from './Toast';
import type { TranslationKey } from '../i18n/translations';

/** What the space bar presses when the keyboard is on it. */
const PRESSED_WITH_SPACE = ['button', 'a[href]', 'summary', ...['button', 'menuitem', 'option', 'checkbox', 'switch', 'tab', 'radio', 'slider'].map((role) => `[role="${role}"]`)].join(', ');

export interface AudioPlayerDeps {
  songs: Song[];
  setSongs: React.Dispatch<React.SetStateAction<Song[]>>;
  selectedSong: Song | null;
  setSelectedSong: (song: Song | null) => void;
  setShowRightSidebar: (show: boolean) => void;
  token: string | null;
  showToast: (message: string, type?: ToastType) => void;
  t: (key: TranslationKey) => string;
}

export function useAudioPlayer({ songs, setSongs, selectedSong, setSelectedSong, setShowRightSidebar, token, showToast, t }: AudioPlayerDeps) {
  // The audio element's listeners are set up once: they read the current words and toast through these refs, so their
  // messages follow a language chosen since the start.
  const tRef = useRef(t);
  tRef.current = t;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const [playQueue, setPlayQueue] = useState<Song[]>([]);
  const [queueIndex, setQueueIndex] = useState(-1);

  const [currentSong, setCurrentSong] = useState<Song | null>(null);

  // Player State
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(() => {
    const stored = localStorage.getItem('volume');
    return stored ? parseFloat(stored) : 0.8;
  });
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'none' | 'all' | 'one'>('all');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentSongIdRef = useRef<string | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const playNextRef = useRef<() => void>(() => {});

  // Player Logic
  const getActiveQueue = useCallback((song?: Song) => {
    if (playQueue.length > 0) return playQueue;
    if (song && songs.some(s => s.id === song.id)) return songs;
    return songs;
  }, [playQueue, songs]);

  /** The song playing, from its start. */
  const replay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    setIsPlaying(true);
    // A refused replay shows the player stopped (it was an unhandled error, with the play button still on pause).
    audio.play().catch((err: unknown) => {
      if (err instanceof Error && err.name === 'AbortError') return;
      setIsPlaying(false);
    });
  }, []);

  /** Shuffle: any song of the queue that can be played, but the one playing. */
  const shuffled = (queue: Song[], currentIndex: number): number | null => {
    const others = queue.flatMap((s, i) => (i !== currentIndex && s.audioUrl && !s.isGenerating ? [i] : []));
    return others.length ? others[Math.floor(Math.random() * others.length)] : null;
  };

  const playNext = useCallback(() => {
    if (!currentSong) return;
    const queue = getActiveQueue(currentSong);
    if (queue.length === 0) return;

    const currentIndex = queueIndex >= 0 && queue[queueIndex]?.id === currentSong.id
      ? queueIndex
      : queue.findIndex(s => s.id === currentSong.id);
    if (currentIndex === -1) return;

    if (repeatMode === 'one') {
      replay();
      return;
    }

    // Find next playable song (has audioUrl and not generating)
    const queueLen = queue.length;
    const other = isShuffle ? shuffled(queue, currentIndex) : null;
    for (let i = 1; i < queueLen; i++) {
      if (isShuffle && other === null) break;
      let nextIndex = other ?? currentIndex + i;
      // In 'none' repeat mode, stop at end of queue
      if (repeatMode === 'none' && nextIndex >= queueLen) break;
      nextIndex = nextIndex % queueLen;

      const candidate = queue[nextIndex];
      if (candidate.audioUrl && !candidate.isGenerating) {
        setQueueIndex(nextIndex);
        setCurrentSong(candidate);
        setIsPlaying(true);
        return;
      }
    }

    // No other song to play: this one again, or the end
    if (repeatMode === 'all' && currentSong.audioUrl) replay();
    else setIsPlaying(false);
  }, [currentSong, queueIndex, isShuffle, repeatMode, getActiveQueue, replay]);

  const playPrevious = useCallback(() => {
    if (!currentSong) return;
    const queue = getActiveQueue(currentSong);
    if (queue.length === 0) return;

    const currentIndex = queueIndex >= 0 && queue[queueIndex]?.id === currentSong.id
      ? queueIndex
      : queue.findIndex(s => s.id === currentSong.id);
    if (currentIndex === -1) return;

    if (currentTime > 3) {
      if (audioRef.current) audioRef.current.currentTime = 0;
      return;
    }

    // Find previous playable song (has audioUrl and not generating)
    const queueLen = queue.length;
    const other = isShuffle ? shuffled(queue, currentIndex) : null;
    for (let i = 1; i < queueLen; i++) {
      if (isShuffle && other === null) break;
      let prevIndex = other ?? currentIndex - i;
      // In 'none' repeat mode, stop at beginning of queue
      if (repeatMode === 'none' && prevIndex < 0) break;
      prevIndex = (prevIndex + queueLen) % queueLen;

      const candidate = queue[prevIndex];
      if (candidate.audioUrl && !candidate.isGenerating) {
        setQueueIndex(prevIndex);
        setCurrentSong(candidate);
        setIsPlaying(true);
        return;
      }
    }

    // No other song to play: this one from its start
    if (audioRef.current) audioRef.current.currentTime = 0;
  }, [currentSong, queueIndex, currentTime, isShuffle, repeatMode, getActiveQueue]);

  useEffect(() => {
    playNextRef.current = playNext;
  }, [playNext]);

  // Audio Setup
  useEffect(() => {
    audioRef.current = new Audio();
    audioRef.current.crossOrigin = "anonymous";
    const audio = audioRef.current;
    audio.volume = volume;

    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const applyPendingSeek = () => {
      if (pendingSeekRef.current === null) return;
      if (audio.seekable.length === 0) return;
      const target = pendingSeekRef.current;
      const safeTarget = Number.isFinite(audio.duration)
        ? Math.min(Math.max(target, 0), audio.duration)
        : Math.max(target, 0);
      audio.currentTime = safeTarget;
      setCurrentTime(safeTarget);
      pendingSeekRef.current = null;
    };

    const onLoadedMetadata = () => {
      setDuration(audio.duration);
      applyPendingSeek();
    };

    const onCanPlay = () => {
      applyPendingSeek();
    };

    const onProgress = () => {
      applyPendingSeek();
    };

    const onEnded = () => {
      playNextRef.current();
    };

    const onError = () => {
      if (audio.error && audio.error.code !== 1) {
        console.error("Audio playback error:", audio.error);
        if (audio.error.code === 4) {
          showToastRef.current(tRef.current('songNotAvailable'), 'error');
        } else {
          showToastRef.current(tRef.current('unableToPlay'), 'error');
        }
      }
      setIsPlaying(false);
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('progress', onProgress);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('progress', onProgress);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the audio element is made once; later volumes go through the volume effect
  }, []);

  // Handle Playback State
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentSong?.audioUrl) return;

    const playAudio = async () => {
      try {
        await audio.play();
      } catch (err) {
        if (err instanceof Error && err.name !== 'AbortError') {
          console.error("Playback failed:", err);
          if (err.name === 'NotSupportedError') {
            showToastRef.current(tRef.current('songNotAvailable'), 'error');
          }
          setIsPlaying(false);
        }
      }
    };

    if (currentSongIdRef.current !== currentSong.id) {
      currentSongIdRef.current = currentSong.id;
      audio.src = currentSong.audioUrl;
      audio.load();
      if (isPlaying) void playAudio();
    } else {
      if (isPlaying) void playAudio();
      else audio.pause();
    }
  }, [currentSong, isPlaying]);

  // Handle Volume
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
    localStorage.setItem('volume', String(volume));
  }, [volume]);

  // Handle Playback Rate
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.defaultPlaybackRate = playbackRate; // what the next song starts with: loading one puts the speed back to it
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Spacebar play/pause. A button reached with the keyboard keeps it (it is how one presses it); one clicked with the mouse still has the
  // focus, and there the bar plays and pauses: pressing Create again would be worse.
  const keyboardFocusRef = useRef(false);
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || e.key.startsWith('Arrow')) keyboardFocusRef.current = true;
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (keyboardFocusRef.current && target?.closest?.(PRESSED_WITH_SPACE)) return;
      e.preventDefault();
      if (currentSong) {
        if (currentSong.audioUrl) {
          setIsPlaying(prev => !prev);
        }
      } else {
        // No song selected — play first available
        const available = songs.filter(s => s.audioUrl && !s.isGenerating);
        if (available.length > 0) {
          playSongRef.current(available[0], available);
        }
      }
    };
    const handlePointerDown = () => { keyboardFocusRef.current = false; };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [currentSong, songs]);

  const togglePlay = () => {
    const song = currentSong || selectedSong;
    if (!song) return;
    if (!song.audioUrl) {
      showToast(t('songNotAvailable'), 'error');
      return;
    }
    // If no currentSong yet, start playing the selected song
    if (!currentSong && song) {
      playSong(song);
      return;
    }
    setIsPlaying(!isPlaying);
  };

  const playFirst = () => {
    const available = songs.filter(s => s.audioUrl && !s.isGenerating);
    if (available.length > 0) {
      playSong(available[0], available);
    }
  };

  const playSong = (song: Song, list?: Song[]) => {
    const nextQueue = list && list.length > 0
      ? list
      : (playQueue.length > 0 && playQueue.some(s => s.id === song.id))
          ? playQueue
          : (songs.some(s => s.id === song.id) ? songs : [song]);
    const nextIndex = nextQueue.findIndex(s => s.id === song.id);
    setPlayQueue(nextQueue);
    setQueueIndex(nextIndex);

    if (currentSong?.id !== song.id) {
      const updatedSong = { ...song, viewCount: (song.viewCount || 0) + 1 };
      setCurrentSong(updatedSong);
      setSelectedSong(updatedSong);
      setIsPlaying(true);
      setSongs(prev => prev.map(s => s.id === song.id ? updatedSong : s));
      if (!isImport(song.id)) songsApi.trackPlay(song.id, token).catch(err => console.error('Failed to track play:', err));
    } else {
      togglePlay();
    }
    if (currentSong?.id === song.id) {
      setSelectedSong(song);
    }
    setShowRightSidebar(true);
  };
  // The spacebar reads the current playSong (its effect is made again only when the song or the list changes).
  const playSongRef = useRef(playSong);
  playSongRef.current = playSong;

  const handleSeek = (time: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (Number.isNaN(audio.duration) || audio.readyState < 1 || audio.seekable.length === 0) {
      pendingSeekRef.current = time;
      return;
    }
    audio.currentTime = time;
    setCurrentTime(time);
  };

  return {
    currentSong, setCurrentSong, isPlaying, setIsPlaying, currentTime, duration, volume, setVolume, playbackRate,
    setPlaybackRate, isShuffle, setIsShuffle, repeatMode, setRepeatMode, playQueue, setPlayQueue, queueIndex,
    playSong, togglePlay, playFirst, playNext, playPrevious, handleSeek, audioRef,
  };
}
