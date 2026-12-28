/* ============================================================================
 * MidiPianoRoll.tsx — piano roll editor with playback
 *
 * Converts a stem to MIDI through /api/midi/convert (basic-pitch, server side —
 * see routes/midi.ts), reads it with @tonejs/midi, then lets the user edit the
 * notes on a canvas: drag a note up or down to change its pitch (the main
 * gesture), sideways to move it, its right end to change its length;
 * double-click to add, Delete to remove, Clean to drop the transcription's
 * debris, Ctrl+Z / Ctrl+Y to undo and redo. "Listen" plays the recording
 * itself at the same place, to compare. Playback (Tone.js), "Sing this
 * melody", Sheet music (ScoreView.tsx) and Download use the edited notes. Nothing is kept on the server
 * besides the conversion; the edits live while the window is open.
 *
 * The notes and their history: pianoRollModel.ts. Geometry and drags:
 * pianoRollView.ts.
 * ==========================================================================*/

import React, { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import { X, Music, Loader2, Play, Pause, Download, Mic, Undo2, Redo2, ZoomIn, ZoomOut, Eraser, FileMusic, Headphones } from 'lucide-react';
import * as Tone from 'tone';
import { Midi } from '@tonejs/midi';
import { useI18n } from '../context/I18nContext';
import { fillTemplate } from '../utils/fillTemplate';
import { useAuth } from '../context/AuthContext';
import { melodyFile, MelodyError, notesEnd } from '../services/melodyRender';
import { stemLabel } from '../services/separateStems';
import { sendMelodyToCreate, uploadMelody } from './singMelody';
import {
  addNote, cleanShortNotes, historyPush, historyRedo, historyStart, historyUndo, melodyTrackIndex, notesFromMidi,
  notesToMidi, removeNote, type History, type RollNote,
} from './pianoRollModel';
import {
  dragMode, dragResult, hitTest, initialView, pitchToY, rowHeight, timeToX, visibleNotes, xToTime, yToPitch, zoomAround,
  type DragMode, type RollView,
} from './pianoRollView';

import type { ScoreSong } from './ScoreView';
import { retryOnce } from './lazyPages';
import { PageErrorBoundary } from './PageErrorBoundary';

const ScoreView = lazy(retryOnce(() => import('./ScoreView').then(m => ({ default: m.ScoreView }))));

interface MidiPianoRollProps {
  audioUrl: string;
  stemName: string;
  /** The song the stem comes from: its title, tempo, key and meter are those of the score. */
  song?: ScoreSong;
  /** Opens the score as soon as the notes are there (the Tools page's "Sheet music"). */
  openScore?: boolean;
  /** The part is sung: its score can show the song's words. */
  sung?: boolean;
  onClose: () => void;
}

/** A press on a note, until it is released: what was grabbed, where, and what the drag became. */
interface Drag {
  id: string;
  part: 'body' | 'edge';
  origin: RollNote;
  startX: number;
  startY: number;
  mode: DragMode | null;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const isBlackKey = (midi: number) => [1, 3, 6, 8, 10].includes(midi % 12);
const ZOOM_STEP = 1.5;
/** Playback starts this long before the chosen note, so that its attack is heard. */
const LEAD_SECONDS = 0.1;

export const MidiPianoRoll: React.FC<MidiPianoRollProps> = ({
  audioUrl,
  stemName,
  song,
  openScore = false,
  sung = false,
  onClose,
}) => {
  const { t } = useI18n();
  const { token } = useAuth();
  const [showScore, setShowScore] = useState(false);
  const [isSinging, setIsSinging] = useState(false);
  const [singError, setSingError] = useState<string | null>(null);
  const [isConverting, setIsConverting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [midi, setMidi] = useState<Midi | null>(null);
  const [history, setHistory] = useState<History>(() => historyStart([]));
  const [preview, setPreview] = useState<RollNote[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [startTime, setStartTime] = useState(0);
  const [pxPerSec, setPxPerSec] = useState<number | null>(null);
  // What is heard: the notes (synth) or the recording they come from. Never both.
  const [playing, setPlaying] = useState<'notes' | 'audio' | null>(null);
  const [listenFailed, setListenFailed] = useState(false);
  // The notes the score writes, while it is open.
  const [written, setWritten] = useState<Set<string> | null>(null);
  const [currentTime, setCurrentTime] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rollRef = useRef<HTMLDivElement>(null);
  const synthRef = useRef<Tone.PolySynth | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const partRef = useRef<Tone.Part | null>(null);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<Drag | null>(null);
  // The drag's latest result, also kept here: a release can come before React has drawn the last move.
  const previewRef = useRef<RollNote[] | null>(null);

  // The pitches the song uses, an octave of margin on each side, rather than all 128.
  const [pitchRange, setPitchRange] = useState<[number, number]>([48, 72]);

  const notes = preview ?? history.present;
  const leftOut = showScore && written ? history.present.filter(n => !written.has(n.id)).length : 0;
  const songEnd = Math.max(midi?.duration ?? 0, notesEnd(notes));

  // --- Conversion audio -> MIDI, once when the window opens ---------------
  // The conversion runs once per audio; its error message reads the current t (the language may change meanwhile).
  const tRef = useRef(t);
  tRef.current = t;
  const openScoreRef = useRef(openScore);
  openScoreRef.current = openScore;
  useEffect(() => {
    let cancelled = false;
    let recording: string | null = null;

    const convert = async () => {
      try {
        const audioBlob = await fetch(audioUrl).then((r) => r.blob());
        if (cancelled) return;
        // Kept for "Listen": the server may let go of the stems after half an hour.
        recording = URL.createObjectURL(audioBlob);
        audioRef.current = new Audio(recording);
        const formData = new FormData();
        formData.append('audio', audioBlob, 'input.audio');
        // The voice of a separation (routes/demucs.ts): the server leaves out what the instruments left in it.
        if (/\/api\/demucs\/stems\/.*\/vocals\.wav$/.test(audioUrl)) formData.append('voice', '1');

        const response = await fetch('/api/midi/convert', { method: 'POST', body: formData });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || fillTemplate(tRef.current('midiFailed'), { status: response.status }));
        }

        // No note heard: the server says so in JSON, there is no MIDI file.
        if (response.headers.get('Content-Type')?.includes('application/json')) throw new Error(tRef.current('midiNoNotes'));

        const blob = await response.blob();
        if (cancelled) return;

        const parsed = new Midi(await blob.arrayBuffer());
        const loaded = notesFromMidi(parsed);
        if (loaded.length > 0) {
          let low = 127;
          let high = 0;
          for (const n of loaded) { low = Math.min(low, n.midi); high = Math.max(high, n.midi); }
          setPitchRange([Math.max(0, low - 12), Math.min(127, high + 12)]);
        }
        // A new song starts a new history: undo never brings back another song's notes.
        setHistory(historyStart(loaded));
        setSelectedId(null);
        setStartTime(0);
        setPxPerSec(null);
        setMidi(parsed);
        if (openScoreRef.current && loaded.length > 0) setShowScore(true);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : tRef.current('midiConversionError'));
      } finally {
        if (!cancelled) setIsConverting(false);
      }
    };

    void convert();
    return () => {
      cancelled = true;
      audioRef.current?.pause();
      audioRef.current = null;
      if (recording) URL.revokeObjectURL(recording);
    };
  }, [audioUrl]);

  /** The view as it is now, measured on the roll (the zoom set when it opens fits DEFAULT_VIEW_SECONDS). */
  const currentView = useCallback((): RollView => {
    const rect = rollRef.current?.getBoundingClientRect();
    const width = rect?.width || 1;
    const height = rect?.height || 1;
    const base = initialView(width, height, pitchRange);
    return { ...base, startTime, pxPerSec: pxPerSec ?? base.pxPerSec };
  }, [pitchRange, startTime, pxPerSec]);

  // --- Drawing --------------------------------------------------------------
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !midi) return;
    const v = currentView();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = v.width * dpr;
    canvas.height = v.height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return; // no 2D canvas (tests): nothing to draw
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, v.width, v.height);

    // Rows: the black keys a shade darker, a line on every C.
    const row = rowHeight(v);
    for (let p = v.minPitch; p <= v.maxPitch; p++) {
      const y = pitchToY(v, p);
      if (isBlackKey(p)) {
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        ctx.fillRect(0, y, v.width, row);
      }
      if (p % 12 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(0, y + row - 1, v.width, 1);
      }
    }

    // One faint line per second.
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let s = Math.ceil(v.startTime); s <= xToTime(v, v.width); s++) ctx.fillRect(timeToX(v, s), 0, 1, v.height);

    for (const note of visibleNotes(notes, v)) {
      const x = timeToX(v, note.time);
      const w = Math.max(note.duration * v.pxPerSec, 2);
      const y = pitchToY(v, note.midi);
      const playedAlready = note.time + note.duration <= currentTime;
      const isLeftOut = showScore && written !== null && !written.has(note.id);
      ctx.fillStyle = isLeftOut ? (playedAlready ? 'rgba(161,161,170,0.4)' : '#a1a1aa') : playedAlready ? 'rgba(236,72,153,0.45)' : '#ec4899';
      ctx.beginPath();
      ctx.roundRect(x, y + 1, w, Math.max(row - 2, 2), 2);
      ctx.fill();
      if (note.id === selectedId) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    const playheadX = timeToX(v, currentTime);
    if (playheadX >= 0 && playheadX <= v.width) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(playheadX, 0, 1.5, v.height);
    }
  }, [midi, notes, currentView, currentTime, selectedId, showScore, written]);

  useEffect(() => { draw(); }, [draw]); // the score too: beside the roll, it changes its width
  useEffect(() => {
    const onResize = () => draw();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [draw]);

  // --- Playback (Tone.js for the notes, an <audio> for the recording) -------
  const stopPlayback = useCallback(() => {
    audioRef.current?.pause();
    partRef.current?.stop();
    partRef.current?.dispose();
    partRef.current = null;
    Tone.Transport.stop();
    Tone.Transport.cancel();
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    setPlaying(null);
  }, []);

  const synth = useCallback((): Tone.PolySynth => {
    if (!synthRef.current) synthRef.current = new Tone.PolySynth(Tone.Synth).toDestination();
    return synthRef.current;
  }, []);

  /** Moves the playhead with what is heard, until its end. */
  const follow = useCallback((now: () => number, isOver: (at: number) => boolean) => {
    const tick = () => {
      const at = now();
      setCurrentTime(at);
      // The view follows the playhead when it leaves the screen.
      const v = currentView();
      if (at > xToTime(v, v.width) || at < v.startTime) setStartTime(Math.max(0, at - 1));
      if (isOver(at)) {
        stopPlayback();
        setCurrentTime(0);
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [currentView, stopPlayback]);

  const startListening = useCallback(async (from?: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    setListenFailed(false);
    audio.currentTime = from ?? currentTime;
    setPlaying('audio');
    follow(() => audio.currentTime, () => audio.ended);
    try {
      await audio.play();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return; // stopped before it started
      console.error('[Piano roll] the recording could not be played:', err);
      stopPlayback();
      setListenFailed(true);
    }
  }, [currentTime, follow, stopPlayback]);

  const startPlayback = useCallback(async (from?: number) => {
    if (!midi) return;
    // Tone.js needs a real user gesture before starting its AudioContext: this button is that gesture.
    await Tone.start();
    const player = synth();
    const played = history.present;
    type NoteEvent = { time: number; note: RollNote };
    const part = new Tone.Part<NoteEvent>((time, { note }) => {
      player.triggerAttackRelease(Tone.Frequency(note.midi, 'midi').toFrequency(), note.duration, time, note.velocity);
    }, played.map((n) => ({ time: n.time, note: n }))).start(0);
    part.loop = false;
    partRef.current = part;

    Tone.Transport.seconds = from ?? currentTime;
    Tone.Transport.start();
    setPlaying('notes');

    const end = Math.max(midi.duration || 0, notesEnd(played));
    follow(() => Tone.Transport.seconds, at => at >= end);
  }, [midi, history.present, currentTime, synth, follow]);

  /** Each button plays and stops its own sound; pressed during the other one, it takes over at the same place. */
  const togglePlay = (what: 'notes' | 'audio') => {
    const wasPlaying = playing;
    if (wasPlaying) stopPlayback();
    if (wasPlaying !== what) void (what === 'notes' ? startPlayback() : startListening());
  };

  // Never leave the synth or the Transport running once the window is closed.
  useEffect(() => () => stopPlayback(), [stopPlayback]);

  // --- Editing ---------------------------------------------------------------
  const commit = useCallback((next: RollNote[]) => setHistory(h => historyPush(h, next)), []);

  /** The notes the score names as not sung go in one step; the roll takes the focus, for Ctrl+Z. */
  const removeNotes = (ids: string[]) => {
    const gone = new Set(ids);
    commit(history.present.filter(n => !gone.has(n.id)));
    if (selectedId && gone.has(selectedId)) setSelectedId(null);
    rollRef.current?.focus({ preventScroll: true });
  };

  /** Where a pointer event falls on the roll, in its own pixels. */
  const local = (e: { clientX: number; clientY: number }) => {
    const rect = rollRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const playNote = (note: RollNote) => {
    void Tone.start().then(() => {
      synth().triggerAttackRelease(Tone.Frequency(note.midi, 'midi').toFrequency(), Math.min(note.duration, 0.5));
    }).catch(() => { /* no audio: the selection still works */ });
  };

  /** The playhead goes to a note just chosen: both buttons then play from it. */
  const cueNote = (note: RollNote) => { if (!playing) setCurrentTime(Math.max(0, note.time - LEAD_SECONDS)); };

  /** A note clicked on the score: chosen here too, heard, and brought into view. */
  const selectFromScore = (id: string) => {
    const note = history.present.find(n => n.id === id);
    if (!note) return;
    setSelectedId(id);
    playNote(note);
    cueNote(note);
    const v = currentView();
    if (note.time < v.startTime || note.time > xToTime(v, v.width)) setStartTime(Math.max(0, note.time - v.width / v.pxPerSec / 3));
    rollRef.current?.focus({ preventScroll: true });
  };

  const seekTo = (time: number) => {
    const next = Math.max(0, Math.min(songEnd, time));
    setCurrentTime(next);
    if (playing) {
      const start = playing === 'notes' ? startPlayback : startListening;
      stopPlayback();
      // Restart from the new place at once: a click during playback means "go there", not "stop".
      setTimeout(() => void start(next), 0);
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !rollRef.current) return;
    rollRef.current.focus();
    const { x, y } = local(e);
    const v = currentView();
    const hit = hitTest(history.present, v, x, y);
    if (!hit) {
      setSelectedId(null);
      seekTo(xToTime(v, x));
      return;
    }
    const origin = history.present.find(n => n.id === hit.id)!;
    setSelectedId(hit.id);
    playNote(origin);
    cueNote(origin);
    dragRef.current = { id: hit.id, part: hit.part, origin, startX: x, startY: y, mode: null };
    rollRef.current.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const { x, y } = local(e);
    const dx = x - drag.startX;
    const dy = y - drag.startY;
    drag.mode ??= dragMode(drag.part, dx, dy, e.shiftKey);
    if (!drag.mode) return;
    previewRef.current = dragResult(history.present, drag.id, drag.mode, drag.origin, dx, dy, currentView());
    setPreview(previewRef.current);
  };

  /** End of a drag, whether released, cancelled or lost: one undo step if it changed something. */
  const endDrag = () => {
    const drag = dragRef.current;
    const moved = previewRef.current;
    dragRef.current = null;
    previewRef.current = null;
    if (drag?.mode && moved) commit(moved);
    setPreview(null);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!midi) return;
    const { x, y } = local(e);
    const v = currentView();
    if (hitTest(history.present, v, x, y)) return;
    const { notes: next, id } = addNote(history.present, { time: xToTime(v, x), midi: yToPitch(v, y) }, melodyTrackIndex(midi));
    commit(next);
    setSelectedId(id);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
      e.preventDefault();
      commit(removeNote(history.present, selectedId));
      setSelectedId(null);
    } else if (mod && (e.key === 'y' || e.key === 'Y' || (e.shiftKey && (e.key === 'z' || e.key === 'Z')))) {
      e.preventDefault();
      setHistory(historyRedo);
    } else if (mod && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      setHistory(historyUndo);
    }
  };

  const zoom = useCallback((factor: number, anchorX?: number) => {
    const v = currentView();
    const z = zoomAround(v, factor, anchorX ?? v.width / 2);
    setPxPerSec(z.pxPerSec);
    setStartTime(z.startTime);
  }, [currentView]);

  // Wheel: Ctrl (or Cmd) zooms around the pointer, otherwise it scrolls in time. Added by hand, not as a React prop,
  // so it can stop the page from zooming or scrolling (React's wheel listener is passive).
  useEffect(() => {
    const el = rollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = currentView();
      if (e.ctrlKey || e.metaKey) {
        zoom(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, e.clientX - el.getBoundingClientRect().left);
      } else {
        const delta = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / v.pxPerSec;
        setStartTime(s => Math.max(0, Math.min(songEnd, s + delta)));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [midi, currentView, zoom, songEnd]);

  // "Sing this melody": the edited notes become an audio guide, imported, and opened in Create as a melody cover.
  const handleSing = async () => {
    if (!midi || !token || isSinging) return;
    stopPlayback();
    setIsSinging(true);
    setSingError(null);
    try {
      const file = await melodyFile(notesToMidi(history.present, midi), stemName, t('melodySuffix'));
      const track = await uploadMelody(file, token);
      sendMelodyToCreate(track);
      onClose();
    } catch (err) {
      setSingError(err instanceof MelodyError
        ? t(err.code === 'NO_NOTES' ? 'melodyNoNotes' : err.code === 'TOO_LONG' ? 'melodyTooLong' : 'melodyBadMidi')
        : err instanceof Error ? err.message : String(err));
    } finally {
      setIsSinging(false);
    }
  };

  const handleDownloadMidi = () => {
    if (!midi) return;
    const blob = new Blob([notesToMidi(history.present, midi).toArray()], { type: 'audio/midi' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${stemName}.mid`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // The edits live only in this window: closing it with some loses them, so ask first (Download or Sing keep them).
  const requestClose = () => {
    if (history.past.length > 0 && !window.confirm(t('pianoRollUnsavedConfirm'))) return;
    onClose();
  };

  const formatTime = (seconds: number): string => {
    if (!Number.isFinite(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const isVoice = stemName === stemLabel('vocals', t);
  const v = midi ? currentView() : null;
  const visibleSeconds = v ? v.width / v.pxPerSec : 0;
  const toolButton = 'p-1.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-white/5 disabled:opacity-40 disabled:hover:bg-transparent transition-colors';

  return (
    <div
      className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-4 cursor-default"
      onClick={requestClose}
    >
      {/* With the score: side by side on a wide screen, one under the other on a narrow one. */}
      <div
        data-testid="roll-and-score"
        className={showScore ? 'flex flex-col xl:flex-row gap-3 w-full max-w-[1900px] h-full overflow-y-auto xl:overflow-hidden' : 'w-full max-w-6xl'}
      >
      <div
        className={`bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-zinc-200 dark:border-white/10 w-full ${showScore ? 'flex-shrink-0 xl:flex-shrink xl:flex-1 xl:min-w-0 xl:overflow-y-auto' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100 dark:border-white/5">
          <div className="flex items-center gap-2">
            <Music size={18} className="text-pink-500" />
            <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
              MIDI — {stemName}
            </h2>
          </div>
          <button
            onClick={requestClose}
            className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-white/5 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {isConverting && (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-zinc-500 dark:text-zinc-400">
              <Loader2 size={16} className="animate-spin" />
              {t('midiConverting')}
            </div>
          )}

          {error && (
            <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">
              {error}
            </div>
          )}

          {midi && !isConverting && v && (
            <>
              <div className="flex items-center gap-1">
                <button className={toolButton} title={t('pianoRollZoomOut')} onClick={() => zoom(1 / ZOOM_STEP)}><ZoomOut size={15} /></button>
                <button className={toolButton} title={t('pianoRollZoomIn')} onClick={() => zoom(ZOOM_STEP)}><ZoomIn size={15} /></button>
                <span className="w-px h-4 bg-zinc-200 dark:bg-white/10 mx-1" />
                <button className={toolButton} title={t('pianoRollUndo')} disabled={history.past.length === 0} onClick={() => setHistory(historyUndo)}><Undo2 size={15} /></button>
                <button className={toolButton} title={t('pianoRollRedo')} disabled={history.future.length === 0} onClick={() => setHistory(historyRedo)}><Redo2 size={15} /></button>
                <span className="w-px h-4 bg-zinc-200 dark:bg-white/10 mx-1" />
                <button
                  className={`${toolButton} flex items-center gap-1 text-[11px] font-medium`}
                  title={t('pianoRollCleanHint')}
                  onClick={() => commit(cleanShortNotes(history.present))}
                >
                  <Eraser size={14} />
                  {t('pianoRollClean')}
                </button>
                <div className="flex-1" />
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {fillTemplate(t('pianoRollNotes'), { count: history.present.length })}
                </span>
              </div>

              <div className={`flex rounded-lg overflow-hidden bg-zinc-950 ${!showScore ? 'h-[max(320px,60vh)]' : leftOut > 0 ? 'h-[max(260px,45vh)] xl:h-[max(260px,calc(100vh-21rem))]' : 'h-[max(260px,45vh)] xl:h-[max(260px,calc(100vh-19rem))]'}`}>
                {/* The keyboard: the C of every octave named on its row. */}
                <div className="relative w-12 flex-shrink-0 border-r border-white/10 select-none" aria-hidden>
                  {Array.from({ length: v.maxPitch - v.minPitch + 1 }, (_, i) => v.maxPitch - i).map(p => (
                    <div
                      key={p}
                      className={`absolute left-0 right-0 text-[9px] leading-none flex items-center justify-end pr-1 ${isBlackKey(p) ? 'bg-zinc-900' : 'bg-zinc-800/60'} ${p % 12 === 0 ? 'text-zinc-300' : 'text-transparent'}`}
                      style={{ top: `${((v.maxPitch - p) / (v.maxPitch - v.minPitch + 1)) * 100}%`, height: `${100 / (v.maxPitch - v.minPitch + 1)}%` }}
                    >
                      {p % 12 === 0 ? `${NOTE_NAMES[0]}${p / 12 - 1}` : ''}
                    </div>
                  ))}
                </div>
                <div
                  ref={rollRef}
                  data-testid="piano-roll"
                  tabIndex={0}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onLostPointerCapture={endDrag}
                  onDoubleClick={onDoubleClick}
                  onKeyDown={onKeyDown}
                  className="relative flex-1 outline-none focus-visible:ring-2 focus-visible:ring-pink-500/50 cursor-pointer touch-none"
                >
                  <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
                </div>
              </div>

              <input
                type="range"
                aria-label={t('pianoRollScroll')}
                className="w-full accent-pink-500"
                min={0}
                max={Math.max(0, songEnd - visibleSeconds)}
                step={0.01}
                value={Math.min(startTime, Math.max(0, songEnd - visibleSeconds))}
                onChange={(e) => setStartTime(Number(e.target.value))}
              />

              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('pianoRollEditHint')}</p>
              {leftOut > 0 && (
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{fillTemplate(t('pianoRollLeftOut'), { count: leftOut })}</p>
              )}

              <div className="flex items-center gap-3">
                <button
                  onClick={() => togglePlay('notes')}
                  title={t('pianoRollPlayNotes')}
                  className="w-10 h-10 flex-shrink-0 rounded-full bg-pink-500 text-white flex items-center justify-center hover:bg-pink-600 transition-colors shadow-lg shadow-pink-500/20"
                >
                  {playing === 'notes' ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
                </button>
                <button
                  onClick={() => togglePlay('audio')}
                  aria-pressed={playing === 'audio'}
                  title={t('pianoRollListenHint')}
                  className="h-10 px-4 flex-shrink-0 rounded-full flex items-center gap-2 text-xs font-medium border border-pink-500/40 text-pink-600 dark:text-pink-400 hover:bg-pink-500/10 transition-colors"
                >
                  {playing === 'audio' ? <Pause size={15} /> : <Headphones size={15} />}
                  {t(isVoice ? 'pianoRollListenVoice' : 'pianoRollListenAudio')}
                </button>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {formatTime(currentTime)} / {formatTime(songEnd)}
                </span>
                <div className="flex-1" />
                <button
                  onClick={() => void handleSing()}
                  disabled={isSinging || !token}
                  className="flex items-center gap-1.5 text-[11px] font-medium text-pink-600 dark:text-pink-400 hover:text-pink-700 dark:hover:text-pink-300 disabled:opacity-50 transition-colors"
                >
                  {isSinging ? <Loader2 size={13} className="animate-spin" /> : <Mic size={13} />}
                  {isSinging ? t('melodyRendering') : t('singThisMelody')}
                </button>
                <button
                  onClick={() => setShowScore(open => !open)}
                  aria-pressed={showScore}
                  className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
                >
                  <FileMusic size={13} />
                  {t('scoreButton')}
                </button>
                <button
                  onClick={handleDownloadMidi}
                  className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
                >
                  <Download size={13} />
                  {t('midiDownload')}
                </button>
              </div>
              {listenFailed && (
                <div role="alert" className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{t('pianoRollListenFailed')}</div>
              )}
              {singError && (
                <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">
                  {singError}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {showScore && (
        <div className="w-full flex-shrink-0 h-[85vh] xl:flex-shrink xl:flex-1 xl:min-w-0 xl:h-full" onClick={(e) => e.stopPropagation()}>
          <PageErrorBoundary resetKey={stemName}>
            <Suspense fallback={null}>
              <ScoreView
                notes={history.present} stemName={stemName} song={song} sung={sung} token={token}
                selectedId={selectedId} onSelect={selectFromScore} onWritten={setWritten} onRemove={removeNotes} onClose={() => setShowScore(false)}
              />
            </Suspense>
          </PageErrorBoundary>
        </div>
      )}
      </div>
    </div>
  );
};
