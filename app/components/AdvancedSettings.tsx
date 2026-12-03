// The Advanced settings of the Create panel (Custom view): a header that folds them, then the parameters file,
// bulk generation, steps, guidance and shift, and the settings panels (guidance schedule, sampling, output, language
// model, AI cover, seed, expert controls). The states stay in CreatePanel, which reads them to build the payload:
// the generation settings come as `settings` and `setters` (useGenerationSettings), the others in small groups.
import React, { type ComponentProps } from 'react';
import { ChevronDown, Settings2, Upload } from 'lucide-react';
import { EditableSlider } from './EditableSlider';
import { GuidanceSettings } from './GuidanceSettings';
import { SamplingSettings } from './SamplingSettings';
import { OutputSettings } from './OutputSettings';
import { UseOpenRouterToggle } from './UseOpenRouterToggle';
import { LmSettings } from './LmSettings';
import { UseAiCoverToggle } from './UseAiCoverToggle';
import { SeedSettings } from './SeedSettings';
import { LmParametersPanel } from './LmParametersPanel';
import { AudioTransformPanel } from './AudioTransformPanel';
import { CotDebugToggles, type CotDebugTogglesValues } from './CotDebugToggles';
import type { GenerationSettingSetters } from './useGenerationSettings';
import type { GenerationSettings } from '../utils/generationSettings';
import { isTurboModel } from '../utils/modelNames';

type Guidance = ComponentProps<typeof GuidanceSettings>;
type Seed = ComponentProps<typeof SeedSettings>;
type Lm = ComponentProps<typeof LmSettings>;

interface Props {
  open: boolean;
  onToggleOpen: () => void;
  settings: GenerationSettings;
  setters: GenerationSettingSetters;
  selectedModel: string;
  turboActive: boolean;
  /** Steps and guidance are remembered per model, and a guidance set by hand is no longer the model's default. */
  onInferenceStepsChange: (steps: number) => void;
  onGuidanceScaleChange: (scale: number) => void;
  onLoadParamsFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
  uploadError: string | null;
  guidance: Omit<Guidance, 'useAdg' | 'onUseAdgChange' | 'turbo' | 't' | 'tf'>;
  fades: Pick<ComponentProps<typeof OutputSettings>, 'fadeIn' | 'fadeOut' | 'onFadeInChange' | 'onFadeOutChange'>;
  useOpenRouter: boolean;
  onUseOpenRouterChange: (value: boolean) => void;
  lm: Omit<Lm, 'useOpenRouter' | 'thinking' | 'onThinkingChange' | 't' | 'tf'>;
  useAiCover: boolean;
  onUseAiCoverChange: (value: boolean) => void;
  token: string | null;
  seed: Pick<Seed, 'seed' | 'randomSeed' | 'onSeedChange' | 'onToggleRandomSeed' | 'retakeEnabled' | 'onRetakeEnabledChange'>;
  lmParams: Pick<ComponentProps<typeof LmParametersPanel>, 'activeLmModel' | 'showLmParams' | 'onToggleShowLmParams'>;
  audioCodes: string;
  onAudioCodesChange: (codes: string) => void;
  cotDebugValues: CotDebugTogglesValues;
  onCotDebugToggle: (key: keyof CotDebugTogglesValues) => void;
  t: Guidance['t'];
  tf: Guidance['tf'];
}

export const AdvancedSettings: React.FC<Props> = ({
  open, onToggleOpen, settings, setters, selectedModel, turboActive, onInferenceStepsChange, onGuidanceScaleChange,
  onLoadParamsFile, uploadError, guidance, fades, useOpenRouter, onUseOpenRouterChange, lm, useAiCover,
  onUseAiCoverChange, token, seed, lmParams, audioCodes, onAudioCodesChange, cotDebugValues, onCotDebugToggle, t, tf,
}) => (
  <>
      {/* ADVANCED SETTINGS */}
      <button
        onClick={onToggleOpen}
        className="w-full flex items-center justify-between px-4 py-3 bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/5 transition-colors"
      >
        <div className="flex items-center gap-2">
          <Settings2 size={16} className="text-zinc-500" />
          <span>{t('advancedSettings')}</span>
        </div>
        <ChevronDown size={16} className={`text-zinc-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="bg-white dark:bg-suno-card rounded-[14px] border border-zinc-200 dark:border-white/5 p-4 space-y-4">
          {/* Load Parameters from JSON */}
          <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-zinc-300 dark:border-white/15 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-white/5 cursor-pointer transition-colors">
            <Upload size={14} />
            {t('loadParametersJson')}
            <input
              type="file"
              accept=".json"
              onChange={onLoadParamsFile}
              className="hidden"
            />
          </label>

          {/* Bulk Generate */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">{t('bulkGenerate')}</label>
              <span className="text-xs font-mono text-zinc-900 dark:text-white bg-zinc-100 dark:bg-black/20 px-2 py-0.5 rounded">
                {settings.bulkCount} {t(settings.bulkCount === 1 ? 'job' : 'jobs')}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 5, 10].map((count) => (
                <button
                  key={count}
                  onClick={() => setters.setBulkCount(count)}
                  className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all ${
                    settings.bulkCount === count
                      ? 'bg-gradient-to-r from-orange-500 to-pink-600 text-white shadow-md'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  {count}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-zinc-500">{t('queueMultipleJobs')}</p>
          </div>

          {/* Inference Steps */}
          <EditableSlider
            label={t('inferenceSteps')}
            value={settings.inferenceSteps}
            min={1}
            max={isTurboModel(selectedModel) ? 20 : 200}
            step={1}
            onChange={onInferenceStepsChange}
            helpText={t('moreStepsBetterQuality')}
            title={tf('hintInferenceSteps', 'More steps usually improves quality but slows generation.')}
          />

          {/* Guidance Scale */}
          <EditableSlider
            label={t('guidanceScale')}
            value={settings.guidanceScale}
            min={0}
            max={selectedModel.includes('merge') ? 100 : 20}
            step={0.1}
            onChange={onGuidanceScaleChange}
            formatDisplay={(val) => val.toFixed(1)}
            helpText={t('howCloselyFollowPrompt')}
            title={tf('hintGuidanceScale', 'How strongly the model follows the prompt. Higher = stricter, lower = freer. 0 = no guidance (turbo).')}
          />

          {/* Shift */}
          <EditableSlider
            label={t('shift')}
            value={settings.shift}
            min={1}
            max={isTurboModel(selectedModel) ? 3 : 5}
            step={isTurboModel(selectedModel) ? 1 : 0.1}
            onChange={setters.setShift}
            formatDisplay={(val) => val.toFixed(1)}
            helpText={t('timestepShiftForBase')}
            title={tf('hintShift', 'Spreads the denoising steps. Turbo models use 3 with 8 steps; base and SFT models use 1 with about 50 steps.')}
          />

          {/* Planification du guidage (CFG) : repliée, masquée en turbo. */}
          <GuidanceSettings
            {...guidance}
            useAdg={settings.useAdg}
            onUseAdgChange={setters.setUseAdg}
            turbo={turboActive}
            t={t}
            tf={tf}
          />

          {/* Échantillonnage, sampler/scheduler et DCW — voir SamplingSettings.tsx. */}
          <SamplingSettings
            audioFormat={settings.audioFormat}
            inferMethod={settings.inferMethod}
            samplerMode={settings.samplerMode}
            schedulerType={settings.schedulerType}
            onAudioFormatChange={setters.setAudioFormat}
            onInferMethodChange={setters.setInferMethod}
            onSamplerModeChange={setters.setSamplerMode}
            onSchedulerTypeChange={setters.setSchedulerType}
            dcwEnabled={settings.dcwEnabled}
            dcwMode={settings.dcwMode}
            dcwScaler={settings.dcwScaler}
            dcwHighScaler={settings.dcwHighScaler}
            dcwWavelet={settings.dcwWavelet}
            onDcwEnabledChange={setters.setDcwEnabled}
            onDcwModeChange={setters.setDcwMode}
            onDcwScalerChange={setters.setDcwScaler}
            onDcwHighScalerChange={setters.setDcwHighScaler}
            onDcwWaveletChange={setters.setDcwWavelet}
            turboActive={turboActive}
            t={t}
            tf={tf}
          />

          {/* Qualité MP3 et fondus — voir OutputSettings.tsx. */}
          <OutputSettings
            audioFormat={settings.audioFormat}
            bitrate={settings.mp3Bitrate}
            sampleRate={settings.mp3SampleRate}
            onBitrateChange={setters.setMp3Bitrate}
            onSampleRateChange={setters.setMp3SampleRate}
            {...fades}
            tf={tf}
          />

          {/* OpenRouter toggle — selects between local LM and remote OpenRouter provider */}
          <UseOpenRouterToggle value={useOpenRouter} onChange={onUseOpenRouterChange} />

          <LmSettings
            {...lm}
            useOpenRouter={useOpenRouter}
            thinking={settings.thinking}
            onThinkingChange={setters.setThinking}
            t={t}
            tf={tf}
          />

          {/* ───── Local AI cover ─────
              Independent of the LLM provider above. When ON, after the audio is done the server draws an album
              cover on the GPU and saves it as the song cover; otherwise the song keeps its default gradient. */}
          <div className="border-t border-zinc-200 dark:border-white/5 pt-2 mt-2">
            <div className="text-[11px] uppercase tracking-wide text-zinc-500 dark:text-zinc-500 mb-1">
              {t('aiCover.sectionTitle')}
            </div>
            <UseAiCoverToggle value={useAiCover} onChange={onUseAiCoverChange} token={token} />
          </div>

          {/* Graine de génération et Nouvelle prise — voir SeedSettings.tsx. */}
          <SeedSettings
            {...seed}
            bulkCount={settings.bulkCount}
            retakeVariance={settings.retakeVariance}
            retakeSeed={settings.retakeSeed}
            onRetakeVarianceChange={setters.setRetakeVariance}
            onRetakeSeedChange={setters.setRetakeSeed}
            t={t}
            tf={tf}
          />

          {/* Divider */}
          <div className="border-t border-zinc-200 dark:border-white/10 pt-4">
            <p className="text-[10px] text-zinc-500 uppercase tracking-wide font-bold mb-3">{t('expertControls')}</p>
          </div>

          {uploadError && (
            <div className="text-[11px] text-rose-500">{uploadError}</div>
          )}

          <LmParametersPanel
            {...lmParams}
            useOpenRouter={useOpenRouter}
            lmTemperature={settings.lmTemperature}
            onLmTemperatureChange={setters.setLmTemperature}
            lmCfgScale={settings.lmCfgScale}
            onLmCfgScaleChange={setters.setLmCfgScale}
            lmTopK={settings.lmTopK}
            onLmTopKChange={setters.setLmTopK}
            lmTopP={settings.lmTopP}
            onLmTopPChange={setters.setLmTopP}
            lmNegativePrompt={settings.lmNegativePrompt}
            onLmNegativePromptChange={setters.setLmNegativePrompt}
            t={t}
            tf={tf}
          />

          <AudioTransformPanel
            audioCodes={audioCodes}
            onAudioCodesChange={onAudioCodesChange}
            t={t}
            tf={tf}
          />

          <CotDebugToggles
            values={cotDebugValues}
            onToggle={onCotDebugToggle}
            t={t}
            tf={tf}
          />
        </div>
      )}
  </>
);
