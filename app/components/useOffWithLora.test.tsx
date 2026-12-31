// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let { useOffWithLora } = await import('./useOffWithLora');
/** The module as a page loaded again has it. */
const reload = async () => { vi.resetModules(); ({ useOffWithLora } = await import('./useOffWithLora')); };

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// A LoRA switches ADG and thinking off. Taken off, they stayed off: the same seed no longer gave the same song.
let root: Root;
let now: { thinking: boolean; useAdg: boolean; setThinking: (v: boolean) => void; setUseAdg: (v: boolean) => void; setLora: (v: boolean) => void; noteModel: (turbo: boolean) => void };
function Panel({ start }: { start: { thinking: boolean; useAdg: boolean } }) {
  const [loraLoaded, setLora] = useState<boolean | null>(null); // not known yet
  const [thinking, setThinking] = useState(start.thinking);
  const [useAdg, setUseAdg] = useState(start.useAdg);
  const noteModel = useOffWithLora({ loraLoaded, thinking, useAdg, setThinking, setUseAdg });
  now = { thinking, useAdg, setThinking, setUseAdg, setLora, noteModel };
  return null;
}
const open = (start: { thinking: boolean; useAdg: boolean }) => {
  root = createRoot(document.createElement('div'));
  act(() => root.render(<Panel start={start} />));
};
const state = () => [now.thinking, now.useAdg];
beforeEach(() => open({ thinking: true, useAdg: true }));
afterEach(() => { act(() => now.setLora(true)); act(() => now.setLora(false)); act(() => root.unmount()); });

it('they come back when the LoRA goes', () => {
  act(() => now.setLora(true));
  expect(state()).toEqual([false, false]);
  act(() => now.setLora(false));
  expect(state()).toEqual([true, true]);
});

it('what was off before stays off', () => {
  act(() => now.setThinking(false));
  act(() => now.setLora(true));
  act(() => now.setLora(false));
  expect(state()).toEqual([false, true]);
});

it('also after a change of tab with the LoRA loaded', () => {
  act(() => now.setLora(true));
  act(() => root.unmount());
  open({ thinking: false, useAdg: true }); // thinking was saved off, ADG is the model's
  expect(state()).toEqual([false, true]);
  act(() => now.setLora(true));
  act(() => now.setLora(false));
  expect(state()).toEqual([true, true]);
});

it('also after the page was reloaded with the LoRA loaded', async () => {
  act(() => now.setLora(true));
  act(() => root.unmount());
  await reload();
  open({ thinking: false, useAdg: true });
  act(() => now.setLora(true));
  act(() => now.setLora(false));
  expect(state()).toEqual([true, true]);
});

it('also when the LoRA went while the page was closed, once it is known to be gone', async () => {
  act(() => now.setLora(true));
  act(() => root.unmount());
  await reload();
  open({ thinking: false, useAdg: true });
  expect(state()).toEqual([false, true]); // not before the engine said so
  act(() => now.setLora(false));
  expect(state()).toEqual([true, true]);
  act(() => now.setThinking(false)); // and only once: what is chosen since stays
  act(() => now.setLora(true));
  act(() => now.setLora(false));
  expect(state()).toEqual([false, true]);
});

it('ADG follows the model chosen meanwhile: never on for a Turbo', () => {
  act(() => now.setLora(true));
  act(() => { now.setUseAdg(false); now.noteModel(true); });
  act(() => now.setLora(false));
  expect(state()).toEqual([true, false]);
});
