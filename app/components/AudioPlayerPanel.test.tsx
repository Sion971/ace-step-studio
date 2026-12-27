import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { en } from '../i18n/en';
import type { TranslationKey } from '../i18n/translations';
import { AudioPlayerPanel } from './AudioPlayerPanel';
import { AUDIO_MODE_MAP, type AudioModeId } from './audioModes';

const t = (key: TranslationKey) => en[key];
const panel = (mode: AudioModeId) => renderToStaticMarkup(
  <AudioPlayerPanel {...({
    activeAudioUrl: '/a.wav', activeAudioMode: AUDIO_MODE_MAP[mode], activeAudioTitle: 'a', activeAudioTime: 0, activeAudioDuration: 9,
    activeAudioPlaying: false, activeAudioElRef: { current: null }, audioCoverStrength: 0.05, coverNoiseStrength: 0, audioTarget: 'source',
    formatTime: String, getAudioLabel: String, t, tf: (key: string, fallback: string) => en[key as TranslationKey] ?? fallback,
  } as unknown as React.ComponentProps<typeof AudioPlayerPanel>)} />);

describe('the help under the cover strength', () => {
  it('says what was measured for a melody, and stays general for a cover', () => {
    expect(panel('melody')).toContain(en.hintMelodyStrength);
    expect(panel('melody')).not.toContain(en.hintAudioCoverStrength);
    expect(panel('cover')).toContain(en.hintAudioCoverStrength);
    expect(panel('cover')).not.toContain(en.hintMelodyStrength);
  });
});
