// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';
import { StemSeparationModal } from './StemSeparationModal';
import { sendMelodyToCreate } from './singMelody';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('the stems window after "Sing this melody"', () => {
  // Break: only the piano roll closes, and the stems window stays over the Create panel that now holds the guide.
  it('closes, so the Create panel is in view', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    const onClose = vi.fn();
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => { root.render(<I18nProvider><StemSeparationModal audioUrl="/a.flac" onClose={onClose} /></I18nProvider>); });
    act(() => { sendMelodyToCreate({ id: 't1', audio_url: '/audio/m.wav', filename: 'Voix (mélodie).wav' }); });
    expect(onClose).toHaveBeenCalled();
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
});
