// @vitest-environment happy-dom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { applyAnalysis, availableFields, timeSignatureValue, type AudioAnalysis } from '../services/audioAnalysis';

const full: AudioAnalysis = { available: true, status: 'ok', caption: 'dreamy synth pop', lyrics: '[Verse]\nla la', bpm: 96, duration: 187.4, keyScale: 'A minor', language: 'fr', timeSignature: '4' };

describe('audio analysis → form', () => {
  it('reduces a time signature to the number the engine takes', () => {
    expect(timeSignatureValue('4/4')).toBe('4');
    expect(timeSignatureValue('6/8')).toBe('6');
    expect(timeSignatureValue('')).toBe('');
  });

  it('lists only what the engine found', () => {
    expect(availableFields({ ...full, lyrics: '', bpm: null, duration: null })).toEqual(['caption', 'keyScale', 'timeSignature', 'language']);
  });

  it('writes only the checked fields', () => {
    const s = { setStyle: vi.fn(), setLyrics: vi.fn(), setBpm: vi.fn(), setKeyScale: vi.fn(), setTimeSignature: vi.fn(), setDuration: vi.fn(), setVocalLanguage: vi.fn() };
    applyAnalysis(full, new Set(['bpm', 'duration', 'timeSignature', 'language']), s);
    expect(s.setBpm).toHaveBeenCalledWith(96);
    expect(s.setDuration).toHaveBeenCalledWith(187);
    expect(s.setTimeSignature).toHaveBeenCalledWith('4');
    expect(s.setVocalLanguage).toHaveBeenCalledWith('fr');
    expect(s.setStyle).not.toHaveBeenCalled();
    expect(s.setLyrics).not.toHaveBeenCalled();
    expect(s.setKeyScale).not.toHaveBeenCalled();
  });
});

describe('AudioAnalysisDialog', () => {
  let root: Root | null = null;
  afterEach(() => { act(() => root?.unmount()); root = null; vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  const mount = async (response: { status: number; body: unknown }, filled = {}) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: response.status < 400, status: response.status, statusText: 'x', json: async () => response.body })));
    const { AudioAnalysisDialog } = await import('./AudioAnalysisDialog');
    const { I18nProvider } = await import('../context/I18nContext');
    const setters = { setStyle: vi.fn(), setLyrics: vi.fn(), setBpm: vi.fn(), setKeyScale: vi.fn(), setTimeSignature: vi.fn(), setDuration: vi.fn(), setVocalLanguage: vi.fn() };
    const onClose = vi.fn();
    const host = document.createElement('div'); document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<I18nProvider><AudioAnalysisDialog audioUrl="/audio/a.mp3" title="a" token="t" filled={filled} setters={setters} autoOpen onAutoOpenChange={() => {}} onClose={onClose} /></I18nProvider>);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return { setters, onClose };
  };

  it('runs by itself, shows the result, and applies the checked fields', async () => {
    const { setters, onClose } = await mount({ status: 200, body: { analysis: full } });
    expect(document.querySelector('[data-testid="analysis-bpm"]')).not.toBeNull();
    await act(async () => { (document.querySelector('[data-testid="analysis-apply"]') as HTMLButtonElement).click(); });
    expect(setters.setBpm).toHaveBeenCalledWith(96);
    expect(setters.setStyle).toHaveBeenCalledWith('dreamy synth pop');
    expect(onClose).toHaveBeenCalled();
  });

  it("offers a song's own lyrics as such, ticked, without speaking of Whisper", async () => {
    const { setters } = await mount({ status: 200, body: { analysis: { ...full, lyricsSource: 'song' } } });
    const text = document.querySelector('[data-testid="audio-analysis"]')!.textContent!;
    expect(text).toContain('from the song');
    expect(text).not.toContain('Whisper');
    await act(async () => { (document.querySelector('[data-testid="analysis-apply"]') as HTMLButtonElement).click(); });
    expect(setters.setLyrics).toHaveBeenCalledWith('[Verse]\nla la');
    expect(setters.setVocalLanguage).toHaveBeenCalledWith('fr');
  });

  // Types into a React text field the way a person does (React tracks the value it set itself).
  const type = async (el: HTMLTextAreaElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
  };

  it('lets the lyrics heard by Whisper be corrected before they go to the form', async () => {
    const { setters } = await mount({ status: 200, body: { analysis: { ...full, lyrics: 'Merci seigneur pour chaque gras', lyricsSource: 'whisper' } } });
    const box = document.querySelector('[data-testid="analysis-lyrics-text"]') as HTMLTextAreaElement;
    expect(box.value).toBe('Merci seigneur pour chaque gras');
    await type(box, '[Chorus]\nMerci Seigneur pour chaque grâce');
    await act(async () => { (document.querySelector('[data-testid="analysis-apply"]') as HTMLButtonElement).click(); });
    expect(setters.setLyrics).toHaveBeenCalledWith('[Chorus]\nMerci Seigneur pour chaque grâce');
  });

  it('keeps the corrected lyrics with the imported audio, so its video shows them', async () => {
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      calls.push({ url, body: JSON.parse(init.body) });
      const body = url.endsWith('/lyrics') ? { saved: true, retimed: true } : { analysis: { ...full, lyricsSource: 'whisper' }, saved: true };
      return { ok: true, status: 200, statusText: 'ok', json: async () => body };
    }));
    const { AudioAnalysisDialog } = await import('./AudioAnalysisDialog');
    const { I18nProvider } = await import('../context/I18nContext');
    const setters = { setStyle: vi.fn(), setLyrics: vi.fn(), setBpm: vi.fn(), setKeyScale: vi.fn(), setTimeSignature: vi.fn(), setDuration: vi.fn(), setVocalLanguage: vi.fn() };
    const onSaved = vi.fn();
    const host = document.createElement('div'); document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<I18nProvider><AudioAnalysisDialog audioUrl="/audio/a.mp3" title="a" token="t" filled={{}} setters={setters} onSaved={onSaved} autoOpen onAutoOpenChange={() => {}} onClose={() => {}} /></I18nProvider>);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    onSaved.mockClear();
    await type(document.querySelector('[data-testid="analysis-lyrics-text"]') as HTMLTextAreaElement, 'Merci Seigneur pour chaque grâce');
    await act(async () => { (document.querySelector('[data-testid="analysis-apply"]') as HTMLButtonElement).click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(calls.at(-1)).toEqual({ url: '/api/audio-analysis/lyrics', body: { audioUrl: '/audio/a.mp3', lyrics: 'Merci Seigneur pour chaque grâce' } });
    expect(onSaved).toHaveBeenCalled();
  });

  it('sends nothing more when the lyrics were not corrected', async () => {
    await mount({ status: 200, body: { analysis: { ...full, lyricsSource: 'whisper' }, saved: true } });
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const before = fetchMock.mock.calls.length;
    await act(async () => { (document.querySelector('[data-testid="analysis-apply"]') as HTMLButtonElement).click(); });
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  it('ticks a field when its text is corrected, and can go back to what was heard', async () => {
    const { setters } = await mount({ status: 200, body: { analysis: full } });
    // The model's lyrics (no Whisper) start unchecked; correcting them ticks them.
    const lyricsBox = document.querySelector('[data-testid="analysis-lyrics"]') as HTMLInputElement;
    expect(lyricsBox.checked).toBe(false);
    const box = document.querySelector('[data-testid="analysis-lyrics-text"]') as HTMLTextAreaElement;
    await type(box, 'corrigé');
    expect(lyricsBox.checked).toBe(true);
    await act(async () => { (document.querySelector('[data-testid="analysis-lyrics-reset"]') as HTMLButtonElement).click(); });
    expect((document.querySelector('[data-testid="analysis-lyrics-text"]') as HTMLTextAreaElement).value).toBe('[Verse]\nla la');
    // The style can be corrected too.
    await type(document.querySelector('[data-testid="analysis-caption-text"]') as HTMLTextAreaElement, 'gospel, nylon guitar, French vocals');
    await act(async () => { (document.querySelector('[data-testid="analysis-apply"]') as HTMLButtonElement).click(); });
    expect(setters.setStyle).toHaveBeenCalledWith('gospel, nylon guitar, French vocals');
    expect(setters.setLyrics).toHaveBeenCalledWith('[Verse]\nla la');
  });

  it('starts with the already-filled fields unchecked', async () => {
    await mount({ status: 200, body: { analysis: full } }, { caption: true });
    expect((document.querySelector('[data-testid="analysis-caption"]') as HTMLInputElement).checked).toBe(false);
    expect((document.querySelector('[data-testid="analysis-bpm"]') as HTMLInputElement).checked).toBe(true);
  });

  it('does not check the model\'s lyrics and language by default (an estimate, often wrong)', async () => {
    await mount({ status: 200, body: { analysis: full } });
    expect((document.querySelector('[data-testid="analysis-lyrics"]') as HTMLInputElement).checked).toBe(false);
    expect((document.querySelector('[data-testid="analysis-language"]') as HTMLInputElement).checked).toBe(false);
    expect((document.querySelector('[data-testid="analysis-caption"]') as HTMLInputElement).checked).toBe(true);
  });

  it('checks the lyrics and language by default when Whisper transcribed them', async () => {
    await mount({ status: 200, body: { analysis: { ...full, lyricsSource: 'whisper' } } });
    expect((document.querySelector('[data-testid="analysis-lyrics"]') as HTMLInputElement).checked).toBe(true);
    expect((document.querySelector('[data-testid="analysis-language"]') as HTMLInputElement).checked).toBe(true);
    expect(document.body.textContent).toContain('Whisper');
  });

  it('says so when the lyrics are the model\'s invention (no Whisper)', async () => {
    await mount({ status: 200, body: { analysis: { ...full, lyricsSource: 'model' } } });
    expect(document.querySelector('[data-testid="analysis-no-whisper"]')).not.toBeNull();
  });

  it('does not say it when Whisper transcribed', async () => {
    await mount({ status: 200, body: { analysis: { ...full, lyricsSource: 'whisper' } } });
    expect(document.querySelector('[data-testid="analysis-no-whisper"]')).toBeNull();
  });

  it('tells the lists when the analysis was kept with the audio', async () => {
    const onSaved = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, statusText: 'x', json: async () => ({ analysis: full, saved: true }) })));
    const { AudioAnalysisDialog } = await import('./AudioAnalysisDialog');
    const { I18nProvider } = await import('../context/I18nContext');
    const host = document.createElement('div'); document.body.appendChild(host);
    root = createRoot(host);
    const setters = { setStyle: vi.fn(), setLyrics: vi.fn(), setBpm: vi.fn(), setKeyScale: vi.fn(), setTimeSignature: vi.fn(), setDuration: vi.fn(), setVocalLanguage: vi.fn() };
    await act(async () => { root!.render(<I18nProvider><AudioAnalysisDialog audioUrl="/a.mp3" title="a" token="t" filled={{}} setters={setters} autoOpen onAutoOpenChange={() => {}} onSaved={onSaved} onClose={() => {}} /></I18nProvider>); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('says so when the engine is busy', async () => {
    await mount({ status: 409, body: { error: 'busy' } });
    expect(document.body.textContent).toContain('busy');
  });
});
