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
      onstop: (() => void) | null = null;
      constructor() { recorders.push(this); }
      start() { this.state = 'recording'; }
      state = 'inactive';
      stop() { this.state = 'inactive'; setTimeout(() => this.onstop?.(), 0); } // like a browser: the end comes later
    }
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    vi.stubGlobal('confirm', () => true);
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

  it('closed during a recording, and opened again: nothing of the former one', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    await open();
    await act(async () => { micButton().click(); });
    await act(async () => { grant(fakeStream()); });
    const recorder = recorders[0] as { state: string; onstop: (() => void) | null };
    expect(recorder.state).toBe('recording');
    await act(async () => { closeButton().click(); });
    recorder.onstop?.(); // the tracks were stopped: the browser ends the recorder by itself
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Enregistrer'))!.click(); });
    expect(recorder.state).toBe('inactive');
    expect(micButton()).toBeDefined();
    expect(container.querySelector('audio')).toBeNull();
  });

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

  it('a recording that cannot be sent stays there, and the reason is in the language of the page', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await open();
    await act(async () => { micButton().click(); });
    await act(async () => { grant(fakeStream()); });
    await act(async () => { micButton().click(); await new Promise((r) => setTimeout(r, 5)); });
    const title = container.querySelector<HTMLInputElement>('input[type="text"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Take one');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent === 'Sauvegarder')!.click(); });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Erreur réseau.');
    expect(container.querySelector('audio')).not.toBeNull();
  });

  const recordOnce = async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    await open();
    await act(async () => { micButton().click(); });
    await act(async () => { grant(fakeStream()); });
  };
  const stopIt = async () => { await act(async () => { micButton().click(); await new Promise((r) => setTimeout(r, 5)); }); };

  it('recorded again with the microphone refused: the former recording is still there', async () => {
    await recordOnce();
    await stopIt();
    expect(container.querySelector('audio')).not.toBeNull();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    await act(async () => { container.querySelector('.lucide-rotate-ccw')!.closest('button')!.click(); });
    expect(container.textContent).toContain('refuse');
    expect(container.querySelector('audio')).not.toBeNull(); // "Save" had nothing to save
  });

  it('asks before a recording is lost', async () => {
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    await recordOnce();
    await act(async () => { closeButton().click(); });
    expect((recorders[0] as { state: string }).state).toBe('recording');
    await stopIt();
    await act(async () => { closeButton().click(); });
    expect([ask.mock.calls.length, container.querySelector('audio') !== null]).toEqual([2, true]);
    ask.mockReturnValue(true);
    await act(async () => { closeButton().click(); });
    expect(container.querySelector('audio')).toBeNull();
  });
});
