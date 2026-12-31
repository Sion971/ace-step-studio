import { describe, expect, it } from 'vitest';
import { buildGenerationPayload, jobSeed, songFields, titleWithTrack, type JobSlot, type PayloadState } from './generationPayload';
import { DEFAULT_GENERATION_SETTINGS } from '../utils/generationSettings';
import type { SongDraft } from '../services/llm/types';

const EMPTY_LATEST = { style: '', lyrics: '', title: '', bpm: 0, keyScale: '', timeSignature: '', duration: -1 };
const DRAFT: SongDraft = {
  title: 'Draft title', caption: 'draft caption', lyrics: '[Verse]\ndraft words', tags: [], bpm: 100,
  keyScale: 'C major', timeSignature: '4', durationSec: 120, coverPrompt: 'a lighthouse at dusk',
} as SongDraft;

function state(over: Partial<PayloadState> = {}): PayloadState {
  return {
    ...DEFAULT_GENERATION_SETTINGS,
    selectedModel: 'acestep-v15-xl-turbo-bf16', turboActive: true, activeLmModel: 'acestep-5Hz-lm-1.7B',
    lmBackend: 'pt', lmModel: 'acestep-5Hz-lm-1.7B', openrouterModel: null, useAiCover: false, songDescription: '',
    randomSeed: true, referenceAudioUrl: '', sourceAudioUrl: '', referenceAudioTitle: '', sourceAudioTitle: '',
    sourceDuration: 0, audioCodes: '', audioMode: 'inspiration', taskType: 'text2music', outpaint: null,
    repaintingStart: 0, repaintingEnd: -1, loraLoaded: false,
    ...over,
  };
}
const typed = { style: 'piano ballad', lyrics: '[Verse]\nmy own words', title: 'My song' };
const JOB: JobSlot = { index: 0, count: 1, seed: -1 };
const build = (over: Partial<PayloadState> = {}, draft: SongDraft | null = null, job: JobSlot = JOB, text = typed) => {
  const s = state(over);
  return buildGenerationPayload(s, songFields(text, s, draft, EMPTY_LATEST), job);
};

describe('songFields: what the song is made of', () => {
  it('takes what the user typed over the pre-flight draft', () => {
    const f = songFields(typed, { ...DEFAULT_GENERATION_SETTINGS, bpm: 84 }, DRAFT, EMPTY_LATEST);
    expect([f.effStyle, f.effTitle, f.effBpm]).toEqual(['piano ballad', 'My song', 84]);
    expect(f.effLyrics).toContain('my own words');
  });

  it('fills the empty fields from the draft, then from the last values the AI buttons streamed in', () => {
    const empty = { style: '', lyrics: '', title: '' };
    const f = songFields(empty, DEFAULT_GENERATION_SETTINGS, DRAFT, EMPTY_LATEST);
    expect([f.effStyle, f.effTitle, f.effBpm, f.effKeyScale, f.effDuration, f.effCoverPrompt])
      .toEqual(['draft caption', 'Draft title', 100, 'C major', 120, 'a lighthouse at dusk']);
    const streamed = { ...EMPTY_LATEST, style: 'streamed style', bpm: 128 };
    const g = songFields(empty, DEFAULT_GENERATION_SETTINGS, null, streamed);
    expect([g.effStyle, g.effBpm]).toEqual(['streamed style', 128]);
  });

  it('sends the marker the engine reads for an instrumental, without a vocal gender in the style', () => {
    const f = songFields(typed, { ...DEFAULT_GENERATION_SETTINGS, instrumental: true, vocalGender: 'female' }, null, EMPTY_LATEST);
    expect(f.finalLyrics).toBe('[Instrumental]');
    expect(f.finalStyle).toBe('piano ballad');
    const sung = songFields(typed, { ...DEFAULT_GENERATION_SETTINGS, vocalGender: 'female' }, null, EMPTY_LATEST);
    expect(sung.finalStyle).toMatch(/female/i);
  });

  it('leaves the lyrics out of a track without a voice, in Extract, Lego and Complete: the engine sang them over the drums', () => {
    const lyricsFor = (taskType: string, trackName: string, completeTrackClasses = '') => {
      const f = songFields(typed, { ...DEFAULT_GENERATION_SETTINGS, vocalLanguage: 'fr', trackName, completeTrackClasses }, null, EMPTY_LATEST, taskType);
      return [f.effLyrics, f.finalLyrics, f.effLanguage];
    };
    expect(lyricsFor('extract', 'drums')).toEqual(['', '', 'unknown']);
    expect(lyricsFor('lego', 'drums')).toEqual(['', '', 'unknown']);
    expect(lyricsFor('complete', '', 'drums, bass')).toEqual(['', '', 'unknown']);
    expect(lyricsFor('complete', 'drums', 'drums, vocals')).toEqual([typed.lyrics, typed.lyrics, 'fr']);
    // The switch of the Lyrics box on "instrumental": no marker either.
    expect(songFields(typed, { ...DEFAULT_GENERATION_SETTINGS, trackName: 'drums', instrumental: true }, DRAFT, EMPTY_LATEST, 'extract').finalLyrics).toBe('');
    for (const [task, track] of [['extract', 'vocals'], ['extract', 'backing_vocals'], ['lego', 'backing_vocals'], ['cover', 'drums']]) {
      expect(lyricsFor(task, track), `${task} ${track}`).toEqual([typed.lyrics, typed.lyrics, 'fr']);
    }
  });

  it('sends no style with Extract, typed, drafted or as a vocal gender: the track asked for is all the engine must read', () => {
    for (const trackName of ['drums', 'vocals']) for (const instrumental of [false, true]) {
      const f = songFields(typed, { ...DEFAULT_GENERATION_SETTINGS, vocalGender: 'male', trackName, instrumental }, DRAFT, { ...EMPTY_LATEST, style: 'streamed' }, 'extract');
      expect([f.effStyle, f.finalStyle], `${trackName} ${instrumental}`).toEqual(['', '']);
    }
    expect(songFields(typed, { ...DEFAULT_GENERATION_SETTINGS, trackName: 'drums' }, null, EMPTY_LATEST, 'lego').finalStyle).toBe(typed.style);
  });

  it('leaves the vocal gender out of a track without a voice: the drums are not "Male vocals"', () => {
    const none = { style: '', lyrics: '', title: '' };
    const styleFor = (taskType: string, trackName: string, completeTrackClasses = '') =>
      songFields(none, { ...DEFAULT_GENERATION_SETTINGS, vocalGender: 'male', trackName, completeTrackClasses }, null, EMPTY_LATEST, taskType).finalStyle;
    expect(styleFor('extract', 'drums')).toBe('');
    expect(styleFor('complete', '', 'drums, bass')).toBe('');
    expect(styleFor('lego', 'backing_vocals')).toBe('Male vocals');
    expect(styleFor('complete', '', 'drums, vocals')).toBe('Male vocals');
    expect(styleFor('cover', 'drums')).toBe('Male vocals'); // the track is only read by the track tasks
  });
});

describe('titleWithTrack: the result of Extract, Lego and Complete is not taken for its source', () => {
  const label = (name: string) => ({ drums: 'batterie', bass: 'basse' })[name] ?? name;
  it.each([
    ['le soleil', 'extract', 'drums', '', 'le soleil (batterie)'],
    ['le soleil', 'complete', '', 'drums, bass', 'le soleil (batterie, basse)'],
    ['le soleil (batterie)', 'extract', 'drums', '', 'le soleil (batterie)'], // made again
    ['le soleil (batterie)', 'extract', 'bass', '', 'le soleil (basse)'], // another track of a result
    ['le soleil (batterie, basse) (guitar)', 'lego', 'bass', '', 'le soleil (basse)'],
    ['le soleil (version 2)', 'extract', 'bass', '', 'le soleil (version 2) (basse)'],
    ['le soleil', 'cover', 'drums', '', 'le soleil'],
    ['', 'lego', 'drums', '', 'batterie'],
  ])('%s, %s', (title, task, track, classes, expected) => {
    expect(titleWithTrack(title, task, track, classes, label)).toBe(expected);
  });
});

describe('buildGenerationPayload: one job of a click', () => {
  it('names the jobs of a click and gives the later ones a random seed', () => {
    const first = build({ randomSeed: false }, null, { index: 0, count: 3, seed: 42 });
    const third = build({ randomSeed: false }, null, { index: 2, count: 3, seed: 7, tempId: 'tmp3' });
    expect([first.title, first.seed, first.randomSeed]).toEqual(['My song (1)', 42, false]);
    expect([third.title, third.randomSeed, (third as { _tempId?: string })._tempId]).toEqual(['My song (3)', true, 'tmp3']);
    expect(build().title).toBe('My song');
  });

  it('never sends the DCW on off a Turbo, nor the flow-edit without a Cover source', () => {
    expect(build({ dcwEnabled: true, turboActive: false }).dcwEnabled).toBe(false);
    expect(build({ dcwEnabled: true, turboActive: true }).dcwEnabled).toBe(true);
    expect(build({ flowEditMorph: true, audioMode: 'cover' }).flowEditMorph).toBe(false);
    expect(build({ flowEditMorph: true, audioMode: 'cover', sourceAudioUrl: '/audio/a.mp3' }).flowEditMorph).toBe(true);
  });

  it('leaves out the cover strength and noise on Repaint and on a per-track task', () => {
    const repaint = build({ taskType: 'repaint', audioCoverStrength: 0.4, coverNoiseStrength: 0.1 });
    expect([repaint.audioCoverStrength, repaint.coverNoiseStrength]).toEqual([undefined, undefined]);
    expect(build({ taskType: 'lego', audioCoverStrength: 0.4 }).audioCoverStrength).toBeUndefined();
    expect(build({ taskType: 'cover', audioCoverStrength: 0.4 }).audioCoverStrength).toBe(0.4);
  });

  it('turns the repaint strength into the engine mode, and sends the window only for Repaint and Lego', () => {
    expect(build({ taskType: 'repaint', repaintStrength: 0 }).repaintMode).toBe('conservative');
    expect(build({ taskType: 'repaint', repaintStrength: 0.5 }).repaintMode).toBe('balanced');
    expect(build({ taskType: 'repaint', repaintStrength: 1 }).repaintMode).toBe('aggressive');
    expect(build({ taskType: 'cover', repaintStrength: 1 }).repaintMode).toBeUndefined();
    expect(build({ taskType: 'repaint', repaintingStart: 10, repaintingEnd: 20 }).repaintingStart).toBe(10);
    expect(build({ taskType: 'text2music', repaintingStart: 10 }).repaintingStart).toBeUndefined();
  });

  it('Extend: repaints from the overlap before the end of the source to the seconds added after it', () => {
    const p = build({ taskType: 'repaint', sourceDuration: 100, outpaint: { overlap: 8, added: 30 } });
    expect([p.repaintingStart, p.repaintingEnd]).toEqual([92, 130]);
  });

  it('sends the retake only when it is switched on', () => {
    expect(build({ retakeEnabled: false, retakeSeed: '77', retakeVariance: 0.3 })).toMatchObject({ retakeSeed: -1, retakeVariance: 0 });
    expect(build({ retakeEnabled: true, retakeSeed: '77', retakeVariance: 0.3 })).toMatchObject({ retakeSeed: 77, retakeVariance: 0.3 });
  });

  it('asks for lyric timing only when there are words to sing, and LM features only with a language model', () => {
    expect(build({ getLrc: true }).getLrc).toBe(true);
    expect(build({ getLrc: true, instrumental: true }).getLrc).toBe(false);
    expect(build({ thinking: true, enhance: true, activeLmModel: '' })).toMatchObject({ thinking: false, enhance: false });
  });

  it('sends the fades only when set, and a local AI cover with a prompt', () => {
    expect(build().fadeInDuration).toBeUndefined();
    expect(build({ fadeInDuration: 2 }).fadeInDuration).toBe(2);
    expect(build().cover).toEqual({ ai: false });
    const s = state({ useAiCover: true });
    const p = buildGenerationPayload(s, songFields(typed, s, DRAFT, EMPTY_LATEST), JOB);
    expect(p.cover).toMatchObject({ ai: true, prompt: 'a lighthouse at dusk' });
  });
});

describe('jobSeed', () => {
  it('-1 when the seed is random; the user\'s for the first job, a new one for the others', () => {
    expect(jobSeed(true, 42, 0)).toBe(-1);
    expect(jobSeed(false, 42, 0)).toBe(42);
    expect(jobSeed(false, 42, 1, () => 0.5)).toBe(Math.floor(0.5 * 4294967295));
  });
});

describe('Reuse reads back what the request sent', () => {
  it('every setting a song restores comes back from the payload under the same name', async () => {
    const { GENERATION_SETTINGS, settingsFromSong } = await import('../utils/generationSettings');
    // Values different from the defaults, in a track task so the track fields are sent.
    const changed = {
      cfgIntervalStart: 0.1, cfgIntervalEnd: 0.9, customTimesteps: '0.9,0.5,0', useCotMetas: false, useCotCaption: false,
      useCotLanguage: false, autogen: true, constrainedDecodingDebug: true, allowLmBatch: false, getScores: true,
      scoreScale: 0.7, lmBatchChunkSize: 4, isFormatCaption: true, trackName: 'drums', completeTrackClasses: 'bass, keys',
      mixWithSource: true, mixStemLevel: 60,
    };
    const lego = build({ ...changed, taskType: 'lego', audioMode: 'lego' });
    const complete = build({ ...changed, taskType: 'complete', audioMode: 'complete' });
    const restored = { ...settingsFromSong(JSON.parse(JSON.stringify(lego))), ...settingsFromSong(JSON.parse(JSON.stringify(complete))) };
    for (const [key, value] of Object.entries(changed)) expect(restored[key as keyof typeof restored], key).toEqual(value);
    // And no setting with a song road is missing from the payload altogether (its name would have drifted).
    const sent = { ...lego, ...complete } as Record<string, unknown>;
    for (const key of Object.keys(GENERATION_SETTINGS) as (keyof typeof GENERATION_SETTINGS)[]) {
      if ((GENERATION_SETTINGS[key] as { song?: string }).song) expect(sent, key).toHaveProperty(key);
    }
  });

  it('the server keeps every one of them in the parameters it stores with the song', async () => {
    const { GENERATION_SETTINGS } = await import('../utils/generationSettings');
    const { GENERATION_FIELDS } = await import('../shared/generation-params');
    for (const key of Object.keys(GENERATION_SETTINGS) as (keyof typeof GENERATION_SETTINGS)[]) {
      if ((GENERATION_SETTINGS[key] as { song?: string }).song) expect(GENERATION_FIELDS, key).toHaveProperty(key);
    }
  });
});
