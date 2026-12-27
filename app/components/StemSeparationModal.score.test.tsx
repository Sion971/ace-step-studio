// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';

const seen = vi.hoisted(() => ({ song: undefined as unknown }));
vi.mock('./MidiPianoRoll', () => ({ MidiPianoRoll: (p: { song?: unknown }) => { seen.song = p.song; return null; } }));
vi.mock('./AudioWaveform', () => ({ AudioWaveform: () => null }));
const { StemSeparationModal } = await import('./StemSeparationModal');
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("the song's tempo, key and meter reach the piano roll, for the score", async () => {
  localStorage.setItem('language', 'en');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).includes('/api/demucs')
    ? new Response(JSON.stringify({ success: true, stems: { vocals: '/v.wav' } }), { headers: { 'Content-Type': 'application/json' } })
    : new Response(new Blob(['x']))));
  const song = { id: 's', title: 'Song', bpm: 85, keyScale: 'E major', timeSignature: '4' };
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => { root.render(<I18nProvider><StemSeparationModal audioUrl="/a.flac" song={song} onClose={() => {}} /></I18nProvider>); });
  const click = async (find: (b: HTMLButtonElement) => boolean | undefined) => {
    await act(async () => { [...container.querySelectorAll('button')].find(find)!.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 5)); });
  };
  await click(b => b.className.includes('w-full') );
  await click(b => /midi/i.test(b.title + b.textContent));
  expect(seen.song).toEqual(song);
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
