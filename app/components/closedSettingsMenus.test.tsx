// @vitest-environment happy-dom
// A closed setting's values in the settings table (utils/generationSettings.ts) are those its menu offers: a value
// added to a menu but not to the table would be dropped by Reuse, the parameters file and the server reload. The
// type check in the table covers the settings typed as a union; this test covers those typed as a plain string or
// number (sampler, scheduler, wavelet, MP3 quality), by reading the menus themselves.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SamplingSettings } from './SamplingSettings';
import { OutputSettings } from './OutputSettings';
import { GENERATION_SETTINGS, type SettingKey } from '../utils/generationSettings';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const noop = () => {};
const t = (k: string) => k;
const tf = (_k: string, f: string) => f;

/** The options of the menu whose current value is `current` (each menu below is given a distinct one). */
function menuOptions(current: string): string[] {
  const select = Array.from(el.querySelectorAll('select')).find((s) => s.value === current);
  expect(select, `a menu showing ${current}`).toBeDefined();
  return Array.from(select!.options).map((o) => o.value).sort();
}

const tableValues = (key: SettingKey) =>
  [...((GENERATION_SETTINGS[key] as { values?: readonly (string | number)[] }).values ?? [])].map(String).sort();

const sampling = (turboActive: boolean) => (
  <SamplingSettings
    audioFormat="flac" inferMethod="ode" samplerMode="heun" schedulerType="karras"
    onAudioFormatChange={noop} onInferMethodChange={noop} onSamplerModeChange={noop} onSchedulerTypeChange={noop}
    dcwEnabled dcwMode="pix" dcwScaler={0.05} dcwHighScaler={0.02} dcwWavelet="db4"
    onDcwEnabledChange={noop} onDcwModeChange={noop} onDcwScalerChange={noop} onDcwHighScalerChange={noop}
    onDcwWaveletChange={noop} turboActive={turboActive} t={t} tf={tf}
  />
);

it('the sampling menus offer exactly the values of the table (full lists: not turbo)', () => {
  act(() => root.render(sampling(false)));
  expect(menuOptions('flac')).toEqual(tableValues('audioFormat'));
  expect(menuOptions('ode')).toEqual(tableValues('inferMethod'));
  expect(menuOptions('heun')).toEqual(tableValues('samplerMode'));
  expect(menuOptions('karras')).toEqual(tableValues('schedulerType'));
});

it('the DCW menus offer exactly the values of the table (shown for a turbo)', () => {
  act(() => root.render(sampling(true)));
  expect(menuOptions('pix')).toEqual(tableValues('dcwMode'));
  expect(menuOptions('db4')).toEqual(tableValues('dcwWavelet'));
});

it('the MP3 menus offer exactly the values of the table', () => {
  act(() => root.render(
    <OutputSettings audioFormat="mp3" bitrate="256k" sampleRate={44100} fadeIn={0} fadeOut={0}
      onBitrateChange={noop} onSampleRateChange={noop} onFadeInChange={noop} onFadeOutChange={noop} tf={tf} />,
  ));
  expect(menuOptions('256k')).toEqual(tableValues('mp3Bitrate'));
  expect(menuOptions('44100')).toEqual(tableValues('mp3SampleRate'));
});
