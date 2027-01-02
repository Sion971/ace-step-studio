// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { expect, it, vi } from 'vitest';

// The welcome window opens 0.3 s after its own script is read. At a first opening, the other scripts of the editor can take longer: it failed
// on what they bring, and was never shown again.
it('the welcome window of the editor waits for the editor', () => {
  vi.useFakeTimers();
  const opened = vi.fn();
  const win = { location: { search: '' }, localStorage: { getItem: () => null, setItem: () => {} } };
  const editor: Record<string, unknown> = { _deps: {} };
  const context = {
    window: win, document: { getElementsByClassName: () => [{}] }, PKAudioEditor: editor, setTimeout, Math,
    PKSimpleModal: function (this: { Show: () => void }, o: { setup: (q: unknown) => void }) {
      o.setup({ el_body: { getElementsByTagName: () => [{ addEventListener: () => {} }] } });
      this.Show = opened;
    },
  };
  vm.runInNewContext(readFileSync(path.join(__dirname, '../server/audio-editor/welcome.js'), 'utf8'), context);
  vi.advanceTimersByTime(1000);
  expect(opened).not.toHaveBeenCalled();
  editor.ui = { InteractionHandler: { checkAndSet: () => {} }, KeyHandler: { addCallback: () => {} } };
  vi.advanceTimersByTime(1000);
  expect(opened).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});
