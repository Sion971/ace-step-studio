// The audio modes of the Create panel (one audio field, one mode menu). Taken out of CreatePanel.tsx as is.
import type React from 'react';
import { Sparkles, RefreshCw, Wand2, Scissors, Repeat, Gauge, ArrowRightToLine, Blocks, Split, Puzzle, Music } from 'lucide-react';
import type { TranslationKey } from '../i18n/translations';

// ---------------------------------------------------------------------------
// AUDIO MODES — un seul emplacement audio, un menu de mode (façon Suno).
//
// `field`    : dans quelle case du payload part l'URL (contrat backend inchangé)
// `taskType` : la valeur envoyee au pipeline quand un audio est charge
// `available`: false = visible dans le menu mais grise (pas encore branche)
//
// Reference et Cover ne peuvent PAS coexister : le pipeline n'arbitre que sur
// `taskType`, qui est unique. Le menu rend cette exclusivite explicite.
// ---------------------------------------------------------------------------
export type AudioModeId =
  | 'cover' | 'inspiration' | 'melody'
  | 'extend' | 'repaint' | 'crop' | 'reverse' | 'speed'
  | 'lego' | 'extract' | 'complete';

export interface AudioModeDef {
  id: AudioModeId;
  group: 'remix' | 'edit' | 'tracks';
  field: 'reference' | 'source';
  taskType: string;
  // Textes affiches : des CLES de traduction (TranslationKey, donc verifiees a la compilation). Ils etaient ecrits en francais dans
  // cette table et s'affichaient tels quels dans toutes les langues.
  labelKey: TranslationKey;
  // Libelle court affiche sur le bouton d'en-tete, ou la place est comptee.
  // « Remplacer une section » debordait du panneau.
  shortKey: TranslationKey;
  descKey: TranslationKey;
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  available: boolean;
}

export const AUDIO_MODES: AudioModeDef[] = [
  // --- REMIX -------------------------------------------------------------
  { id: 'cover',       group: 'remix', field: 'source',    taskType: 'cover',
    labelKey: 'audioModeCover', shortKey: 'audioModeCover', descKey: 'audioModeCoverDesc',
    icon: RefreshCw, available: true },
  { id: 'inspiration', group: 'remix', field: 'reference', taskType: 'text2music',
    labelKey: 'audioModeInspiration', shortKey: 'audioModeInspiration', descKey: 'audioModeInspirationDesc',
    icon: Sparkles, available: true },
  // A cover of MIDI notes played on a synth (a .mid, or the piano roll's "Sing this melody"): services/melodyRender.ts.
  { id: 'melody',      group: 'remix', field: 'source',    taskType: 'cover',
    labelKey: 'audioModeMelody', shortKey: 'audioModeMelody', descKey: 'audioModeMelodyDesc',
    icon: Music, available: true },
  // --- MODIFICATION ------------------------------------------------------
  { id: 'repaint',     group: 'edit',  field: 'source',    taskType: 'repaint',
    labelKey: 'audioModeRepaint', shortKey: 'audioModeRepaintShort', descKey: 'audioModeRepaintDesc',
    icon: Wand2, available: true },
  { id: 'extend',      group: 'edit',  field: 'source',    taskType: 'repaint',
    labelKey: 'audioModeExtend', shortKey: 'audioModeExtend', descKey: 'audioModeExtendDesc',
    icon: ArrowRightToLine, available: true },
  { id: 'crop',        group: 'edit',  field: 'source',    taskType: 'cover',
    labelKey: 'audioModeCrop', shortKey: 'audioModeCrop', descKey: 'audioModeCropDesc',
    icon: Scissors, available: true },
  { id: 'reverse',     group: 'edit',  field: 'source',    taskType: 'cover',
    labelKey: 'audioModeReverse', shortKey: 'audioModeReverse', descKey: 'audioModeReverseDesc',
    icon: Repeat, available: true },
  { id: 'speed',       group: 'edit',  field: 'source',    taskType: 'cover',
    labelKey: 'audioModeSpeed', shortKey: 'audioModeSpeed', descKey: 'audioModeSpeedDesc',
    icon: Gauge, available: true },
  // --- PISTES (modele base pur uniquement : voir isPureBaseModel) ---------
  { id: 'lego',        group: 'tracks', field: 'source',   taskType: 'lego',
    labelKey: 'audioModeLego', shortKey: 'audioModeLego', descKey: 'audioModeLegoDesc',
    icon: Blocks, available: true },
  { id: 'extract',     group: 'tracks', field: 'source',   taskType: 'extract',
    labelKey: 'audioModeExtract', shortKey: 'audioModeExtract', descKey: 'audioModeExtractDesc',
    icon: Split, available: true },
  { id: 'complete',    group: 'tracks', field: 'source',   taskType: 'complete',
    labelKey: 'audioModeComplete', shortKey: 'audioModeComplete', descKey: 'audioModeCompleteDesc',
    icon: Puzzle, available: true },
];

export const isTrackTask = (task: string) => task === 'lego' || task === 'extract' || task === 'complete';

export const AUDIO_MODE_MAP = AUDIO_MODES.reduce((acc, m) => {
  acc[m.id] = m;
  return acc;
}, {} as Record<AudioModeId, AudioModeDef>);

// The cover settings each mode starts with, applied every time the mode is chosen (over a manual setting of the mode
// before, on purpose). Empirical values of one user's listening tests, not a controlled measurement.
const MODE_DEFAULTS: Partial<Record<AudioModeId, { strength: number; noise: number }>> = {
  cover: { strength: 0.15, noise: 0.12 },
  // A cover of the audio played backwards: at 0.15 the lyrics are sung, at 0.4 three quarters of them were lost (one listening test).
  reverse: { strength: 0.15, noise: 0.12 },
  // A cover of the audio sped up or slowed down: 0.15 was the best in a listening test, 0.4 gave artefacts.
  speed: { strength: 0.15, noise: 0.12 },
  crop: { strength: 0.15, noise: 0.12 },
  inspiration: { strength: 0.40, noise: 0 },
};

/**
 * The cover strength and fidelity a mode starts with, or null when it has none. Melody depends on the model: a guide
 * without a voice says nothing of where the words go, and above these values lines were dropped (December 2026 test:
 * a merge model sang every line at 5 %, the final chorus was lost at 10 %; a turbo model sang them all at 15 %).
 */
export function audioModeDefaults(mode: AudioModeId, ditModel: string): { strength: number; noise: number } | null {
  if (mode === 'melody') return { strength: /merge/i.test(ditModel) ? 0.05 : 0.15, noise: 0 };
  return MODE_DEFAULTS[mode] ?? null;
}

/** Modes that make no sense without a source audio: Create says it is missing (and what is made otherwise). */
export function needsSource(mode: AudioModeId): boolean {
  return mode === 'cover' || mode === 'reverse' || mode === 'speed' || mode === 'crop' || mode === 'extend' || mode === 'melody';
}

/** Modes whose source must not change the title, lyrics, style, language, tempo or key typed (a melody has none of its own). */
export function keepsCreateFields(mode: AudioModeId): boolean {
  return mode === 'melody';
}
