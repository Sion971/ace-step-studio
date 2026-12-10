// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceRecorder } from './VoiceRecorder';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Closing the window while the browser was still asking for the microphone: once access was granted, the recording
// started anyway, window closed, and the microphone stayed on until the user left the Create page.
describe('voice recorder: the microphone', () => {
  let container: HTMLDivElement;
  let root: Root;
  let grant: (stream: MediaStream) => void;
  const stopTrack = vi.fn();
  const recorders: unknown[] = [];

  beforeEach(() => {
    stopTrack.mockClear();
    recorders.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(() => new Promise<MediaStream>((resolve) => { grant = resolve; })) },
    });
    class FakeRecorder {
      static isTypeSupported() { return true; }
      mimeType = 'audio/webm';
      ondataavailable: unknown = null;
      onstop: unknown = null;
      constructor() { recorders.push(this); }
      start() {}
      stop() {}
    }
    vi.stubGlobal('MediaRecorder', FakeRecorder);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const fakeStream = () => ({ getTracks: () => [{ stop: stopTrack }] }) as unknown as MediaStream;
  const open = async () => {
    await act(async () => { root.render(<VoiceRecorder token="tok" onSongCreated={() => {}} tf={(_k: string, fallback: string) => fallback} />); });
    await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Enregistrer'))!.click(); });
  };
  const micButton = () => [...document.body.querySelectorAll('button')].find((b) => b.className.includes('w-20 h-20')) as HTMLButtonElement;
  const closeButton = () => [...document.body.querySelectorAll('button')].find((b) => b.className.includes('p-1.5 rounded-lg')) as HTMLButtonElement;

  it('a window closed while access was being asked does not start recording, and lets go of the microphone', async () => {
    await open();
    await act(async () => { micButton().click(); });
    await act(async () => { closeButton().click(); });
    await act(async () => { grant(fakeStream()); });
    expect(recorders).toHaveLength(0);
    expect(stopTrack).toHaveBeenCalled();
  });

  it('a window left open records once access is granted', async () => {
    await open();
    await act(async () => { micButton().click(); });
    await act(async () => { grant(fakeStream()); });
    expect(recorders).toHaveLength(1);
    expect(stopTrack).not.toHaveBeenCalled();
  });
});
