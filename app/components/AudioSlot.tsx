// The audio slot of the Create panel (Custom view): one slot and a mode menu (Suno's way) for the reference or the
// source audio, the player and its settings, then what the mode asks for (speed, length added by Extend, the part
// Crop keeps, the track of Lego / Extract / Complete, flow-edit for a Cover). The audio's state comes from
// useAudioSource as one object (`audio`); the modes' flags are worked out in CreatePanel, which also reads them.
import React, { type ComponentProps } from 'react';
import { Loader2 } from 'lucide-react';
import { AudioModeHeader } from './AudioModeHeader';
import { AudioPlayerPanel } from './AudioPlayerPanel';
import { TrackPicker, type TrackMode } from './TrackPicker';
import { FlowEditSettings } from './FlowEditSettings';
import { SPEED_FACTORS, EXTEND_CHOICES, type useAudioSource } from './useAudioSource';
import type { GenerationSettingSetters } from './useGenerationSettings';
import type { GenerationSettings } from '../utils/generationSettings';

type Header = ComponentProps<typeof AudioModeHeader>;

interface Props {
  audio: ReturnType<typeof useAudioSource>;
  settings: GenerationSettings;
  setters: GenerationSettingSetters;
  taskType: string;
  /** The region of the waveform (repaint, Lego, Crop): seconds, end -1 for the end of the audio. */
  repaintingStart: number;
  repaintingEnd: number;
  onRepaintingStartChange: (seconds: number) => void;
  onRepaintingEndChange: (seconds: number) => void;
  isRepaintMode: boolean;
  isLegoMode: boolean;
  isRegionSelecting: boolean;
  isTrackMode: boolean;
  isExtendMode: boolean;
  isCropSelecting: boolean;
  /** Extend: the length setting gives way to what is added after the source. */
  outpaintActive: boolean;
  coverModeMissingSource: boolean;
  cropRegionUsable: boolean;
  onApplyCrop: () => void;
  track: Omit<ComponentProps<typeof TrackPicker>, 'mode' | 'hasAudio' | 'tf'>;
  /** Opens the analysis of the loaded audio; absent when signed out. */
  onAnalyze?: () => void;
  formatTime: (seconds: number) => string;
  language: string;
  t: Header['t'];
  tf: Header['tf'];
}

export const AudioSlot: React.FC<Props> = ({
  audio, settings, setters, taskType, repaintingStart, repaintingEnd, onRepaintingStartChange, onRepaintingEndChange,
  isRepaintMode, isLegoMode, isRegionSelecting, isTrackMode, isExtendMode, isCropSelecting, outpaintActive,
  coverModeMissingSource, cropRegionUsable, onApplyCrop, track, onAnalyze, formatTime, language, t, tf,
}) => {
  const {
    activeAudioDuration, activeAudioElRef, activeAudioInputRef, activeAudioMode, activeAudioPlaying,
    activeAudioTime, activeAudioTitle, activeAudioUrl, audioAddMenuRef, audioMenuRef, audioMode, audioTarget,
    changeAudioMode, clearActiveAudio, getAudioLabel, handleDrop, isDraggingFile, isReferenceTarget,
    openAudioModal, setShowAudioAddMenu, setShowAudioMenu, showAudioAddMenu, showAudioMenu, sourceAudioUrl,
    toggleAudio, processingKind, processError, speedFactor, speedKeepPitch, chooseSpeed, extendSeconds,
    setExtendSeconds, melodyError, isRenderingMelody,
  } = audio;
  // One slot rather than the old REFERENCE and COVER windows: the pipeline decides on `taskType`, which is single,
  // so two slots at once always left one of them inert.
  return (
    <div
      onDrop={(e) => { e.stopPropagation(); handleDrop(e, audioTarget); e.currentTarget.classList.remove('ring-2', 'ring-zinc-400/50'); }}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.add('ring-2', 'ring-zinc-400/50'); }}
      onDragLeave={(e) => { e.currentTarget.classList.remove('ring-2', 'ring-zinc-400/50'); }}
      className="bg-white dark:bg-[#1a1a1f] rounded-[14px] border border-zinc-200 dark:border-white/5 transition-shadow relative"
    >
      {/* En-tete : libelle + selecteur de mode — voir AudioModeHeader.tsx */}
      <AudioModeHeader
        activeAudioUrl={activeAudioUrl}
        activeAudioMode={activeAudioMode}
        audioMode={audioMode}
        showAudioAddMenu={showAudioAddMenu}
        onToggleAudioAddMenu={() => { setShowAudioAddMenu((v) => !v); setShowAudioMenu(false); }}
        audioAddMenuRef={audioAddMenuRef}
        onSelectFromLibrary={() => { setShowAudioAddMenu(false); openAudioModal(audioTarget, 'uploads'); }}
        onSelectUpload={() => { setShowAudioAddMenu(false); activeAudioInputRef.current?.click(); }}
        showAudioMenu={showAudioMenu}
        onToggleAudioMenu={() => { setShowAudioMenu((v) => !v); setShowAudioAddMenu(false); }}
        audioMenuRef={audioMenuRef}
        onChangeAudioMode={changeAudioMode}
        t={t}
        tf={tf}
      />

      {/* Corps : lecteur + reglages contextuels — voir AudioPlayerPanel.tsx */}
      <AudioPlayerPanel
        activeAudioUrl={activeAudioUrl}
        activeAudioMode={activeAudioMode}
        activeAudioTitle={activeAudioTitle}
        activeAudioTime={activeAudioTime}
        activeAudioDuration={activeAudioDuration}
        activeAudioPlaying={activeAudioPlaying}
        activeAudioElRef={activeAudioElRef}
        isReferenceTarget={isReferenceTarget}
        isRepaintMode={isRepaintMode || isLegoMode || isRegionSelecting}
        hideRepaintStrength={isLegoMode || isRegionSelecting}
        hideSettings={outpaintActive}
        isTrackMode={isTrackMode}
        isDraggingFile={isDraggingFile}
        coverModeMissingSource={coverModeMissingSource}
        audioCoverStrength={settings.audioCoverStrength}
        onAudioCoverStrengthChange={setters.setAudioCoverStrength}
        coverNoiseStrength={settings.coverNoiseStrength}
        onCoverNoiseStrengthChange={setters.setCoverNoiseStrength}
        audioTarget={audioTarget}
        repaintStrength={settings.repaintStrength}
        onRepaintStrengthChange={setters.setRepaintStrength}
        repaintingStart={repaintingStart}
        onRepaintingStartChange={onRepaintingStartChange}
        repaintingEnd={repaintingEnd}
        onRepaintingEndChange={onRepaintingEndChange}
        onToggleAudio={() => toggleAudio(audioTarget)}
        onClearAudio={clearActiveAudio}
        onAnalyze={onAnalyze}
        formatTime={formatTime}
        getAudioLabel={getAudioLabel}
        t={t}
        tf={tf}
      />

      {audioMode === 'speed' && (
        <div className="px-2 flex flex-wrap items-center gap-1.5 text-[11px]" data-speed-options>
          <span className="text-zinc-500 mr-1">{t('speedFactor')}</span>
          {SPEED_FACTORS.map(factor => (
            <button
              key={factor}
              type="button"
              aria-pressed={speedFactor === factor}
              disabled={processingKind !== null}
              onClick={() => chooseSpeed(factor, speedKeepPitch)}
              className={`px-2 py-0.5 rounded-md border transition-colors disabled:opacity-50 ${speedFactor === factor
                ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                : 'border-zinc-300 dark:border-white/10 text-zinc-600 dark:text-zinc-400 hover:border-pink-400'}`}
            >
              ×{factor.toLocaleString(language)}
            </button>
          ))}
          <label className="ml-2 flex items-center gap-1 text-zinc-600 dark:text-zinc-400 cursor-pointer" title={t('speedKeepPitchHint')}>
            <input
              type="checkbox"
              checked={speedKeepPitch}
              disabled={processingKind !== null}
              onChange={(e) => chooseSpeed(speedFactor, e.target.checked)}
            />
            {t('speedKeepPitch')}
          </label>
        </div>
      )}
      {isExtendMode && sourceAudioUrl && (
        <div className="px-2 space-y-1 text-[11px]" data-extend-options>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-zinc-500 mr-1">{t('extendAdd')}</span>
            {EXTEND_CHOICES.map(seconds => (
              <button
                key={seconds}
                type="button"
                aria-pressed={extendSeconds === seconds}
                onClick={() => setExtendSeconds(seconds)}
                className={`px-2 py-0.5 rounded-md border transition-colors ${extendSeconds === seconds
                  ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                  : 'border-zinc-300 dark:border-white/10 text-zinc-600 dark:text-zinc-400 hover:border-pink-400'}`}
              >
                +{seconds} s
              </button>
            ))}
          </div>
          <p className="text-zinc-500 leading-snug">{t('extendHint')}</p>
        </div>
      )}
      {isCropSelecting && (
        <div className="px-2 flex items-center gap-2 text-[11px]" data-crop-options>
          <button
            type="button"
            disabled={!cropRegionUsable || processingKind !== null}
            onClick={onApplyCrop}
            className="px-2 py-0.5 rounded-md border border-pink-500 text-pink-600 dark:text-pink-300 hover:bg-pink-500/10 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t('cropApply')}
          </button>
          <span className="text-zinc-500">{t('cropHint')}</span>
        </div>
      )}
      {processingKind && (
        <div className="px-2 flex items-center gap-2 text-[11px] text-zinc-500" data-reversing>
          <Loader2 size={12} className="animate-spin" />
          {t(processingKind === 'speed' ? 'changingSpeed' : processingKind === 'crop' ? 'croppingAudio' : 'reversingAudio')}
        </div>
      )}
      {isRenderingMelody && (
        <div className="px-2 flex items-center gap-2 text-[11px] text-zinc-500">
          <Loader2 size={12} className="animate-spin" />
          {t('melodyRendering')}
        </div>
      )}
      {melodyError && (
        <div className="px-2 text-[11px] text-rose-500">{melodyError}</div>
      )}
      {processError && !processingKind && (
        <div className="px-2 text-[11px] text-rose-500">
          {t(processError.kind === 'speed' ? 'speedFailed' : processError.kind === 'crop' ? 'cropFailed' : 'reverseFailed')} {processError.message}
        </div>
      )}

      {isTrackMode && (
        <TrackPicker
          {...track}
          mode={audioMode as TrackMode}
          hasAudio={!!sourceAudioUrl.trim()}
          tf={tf}
        />
      )}

      {/* Flow-edit — voir FlowEditSettings.tsx. Il a besoin d'un audio SOURCE : il n'a donc sa place que dans le mode Cover, ici,
          et pas dans les reglages avances. Les six etats restent dans CreatePanel. */}
      {audioMode === 'cover' && sourceAudioUrl.trim() && (
        <div className="px-3 pb-3">
          <FlowEditSettings
            taskType={taskType}
            morph={settings.flowEditMorph}
            sourceCaption={settings.flowEditSourceCaption}
            sourceLyrics={settings.flowEditSourceLyrics}
            nMin={settings.flowEditNMin}
            nMax={settings.flowEditNMax}
            nAvg={settings.flowEditNAvg}
            onMorphChange={setters.setFlowEditMorph}
            onSourceCaptionChange={setters.setFlowEditSourceCaption}
            onSourceLyricsChange={setters.setFlowEditSourceLyrics}
            onNMinChange={setters.setFlowEditNMin}
            onNMaxChange={setters.setFlowEditNMax}
            onNAvgChange={setters.setFlowEditNAvg}
            tf={tf}
          />
        </div>
      )}
    </div>
  );
};
