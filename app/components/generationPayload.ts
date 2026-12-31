// The request a click on Create sends to the server, built without React: what CreatePanel's handleGenerate used to
// assemble inline, in two steps.
//   1. songFields: the style, lyrics, title and metadata of the song, from what the user typed, else the pre-flight
//      draft of this click, else the last values the AI buttons streamed in.
//   2. buildGenerationPayload: the request of one job, which leaves out what the current task must not receive
//      (cover strength on Repaint, DCW off a Turbo, flow-edit without a source…).
// Tested in generationPayload.test.ts; the click itself (counter, temporary cards, pre-flight queue) stays in the panel.
import { TRACK_NAMES } from './TrackPicker';
import type { GenerationParams } from '../types';
import type { SongDraft } from '../services/llm/types';
import type { GenerationSettings } from '../utils/generationSettings';
import { buildCoverPrompt } from '../services/cover/prompts';
import { effectiveLanguage } from '../services/localDraft';
import { cleanText } from '../utils/cleanText';
import { hasSungLyrics } from '../utils/sungLyrics';
import { styleWithVocalGender } from '../utils/vocalGender';
import { isTrackTask, type AudioModeId } from './audioModes';

/** What the user typed, and the last values the AI buttons streamed into the fields. */
export interface SongTexts {
  style: string;
  lyrics: string;
  title: string;
}
export interface LatestFields extends SongTexts {
  bpm: number;
  keyScale: string;
  timeSignature: string;
  duration: number;
}

export interface SongFields {
  effStyle: string;
  effLyrics: string;
  effTitle: string;
  effBpm: number;
  effKeyScale: string;
  effTimeSig: string;
  effDuration: number;
  effCoverPrompt: string;
  effLanguage: string;
  styleWithGender: string;
  finalLyrics: string;
  finalStyle: string;
}

export function songFields(
  typed: SongTexts,
  settings: Pick<GenerationSettings, 'bpm' | 'keyScale' | 'timeSignature' | 'duration' | 'vocalLanguage' | 'vocalGender' | 'instrumental' | 'trackName' | 'completeTrackClasses'>,
  d: SongDraft | null,
  latest: LatestFields,
  taskType = '',
): SongFields {
  const { style, lyrics, title } = typed;
  const { bpm, keyScale, timeSignature, duration, vocalLanguage, vocalGender, instrumental } = settings;
  // Extract: the engine must read the track asked for and nothing else. With a description it tends to play the whole song again
  // (acestep/inference.py says so of those of the language model); the server names the track instead.
  const isExtract = taskType === 'extract';
  const effStyle = isExtract ? '' : style.trim() || d?.caption || latest.style || style;
  const tracks = taskType === 'complete' ? settings.completeTrackClasses : settings.trackName;
  const hasNoVoice = isTrackTask(taskType) && !/vocals/i.test(tracks);
  // Extracting a track without a voice: no lyrics. With them the engine sang them over the drums (listening test of 30 December 2026, same seed).
  const isSilent = hasNoVoice && isExtract;
  const effLyrics = isSilent ? '' : cleanText(lyrics) || d?.lyrics || latest.lyrics || lyrics;
  const effTitle = title.trim() || d?.title || latest.title || title;
  // Meme correctif que effStyle/effLyrics/effTitle (ci-dessus) : la
  // valeur saisie par l'utilisateur doit gagner, pas le brouillon du
  // pre-vol ni une ref potentiellement obsolete. Ces quatre lignes avaient
  // garde l'ancien ordre (brouillon/ref avant la valeur utilisateur) alors
  // que les trois champs voisins avaient deja ete corriges — un BPM fixe
  // manuellement pouvait donc etre ecrase silencieusement. Trouve par
  // balayage systematique du meme motif "controle cache/etat partage" que
  // les correctifs Force/Fidelite/Instruction de cette session.
  // `effectiveCustomMode` referencait autrefois cette condition — retiree
  // avec la suppression du mode Simple, elle valait toujours `true`.
  const effBpm = bpm > 0 ? bpm : (d?.bpm || latest.bpm || bpm);
  const effKeyScale = keyScale || (d?.keyScale || latest.keyScale || keyScale);
  const effTimeSig = timeSignature || (d?.timeSignature || latest.timeSignature || timeSignature);
  const effDuration = duration > 0 ? duration : (d?.durationSec || latest.duration || duration);
  // LLM-tailored cover prompt for this exact song. Empty string falls
  // through to the keyword-based default in buildCoverPrompt.
  const effCoverPrompt = d?.coverPrompt || '';
  // Langue : le choix de l'utilisateur, sinon (Auto) celle dans laquelle le LM local a ecrit les paroles.
  const effLanguage = isSilent ? 'unknown' : effectiveLanguage(vocalLanguage, d?.language);

  // Genre de la voix : une voix principale de l'autre genre nommee dans le style est basculee, et la ligne
  // « Male/Female vocals » n'est ajoutee que si le style ne nomme pas deja ce genre (voir utils/vocalGender.ts).
  // Une tache par piste sans voix (batterie, basse…) n'en recoit pas : « Male vocals » y remplacait la description de la piste.
  const styleWithGender = styleWithVocalGender(effStyle, hasNoVoice || isExtract ? '' : vocalGender);

  // Le moteur ignore le drapeau `instrumental` de la charge utile : seul le
  // contenu du champ paroles est interprété. On force donc le marqueur qu'il
  // reconnaît, et on neutralise l'indice de genre vocal, qui pousserait le
  // modèle vers du chant.
  const finalLyrics = instrumental && !isSilent ? '[Instrumental]' : effLyrics;
  const finalStyle = instrumental ? effStyle : styleWithGender;
  return {
    effStyle, effLyrics, effTitle, effBpm, effKeyScale, effTimeSig, effDuration, effCoverPrompt, effLanguage,
    styleWithGender, finalLyrics, finalStyle,
  };
}

/**
 * The title of what a track task makes: "Le soleil (drums)", or the result would be taken for its source. Made again from that title, it
 * is not added twice. Without a title: the track alone.
 */
export function titleWithTrack(title: string, taskType: string, trackName: string, completeTrackClasses: string, label: (name: string) => string): string {
  if (!isTrackTask(taskType)) return title;
  const tracks = (taskType === 'complete' ? completeTrackClasses.split(',') : [trackName]).map((name) => name.trim()).filter(Boolean).map(label).join(', ');
  const isTrack = new Set<string>(TRACK_NAMES.flatMap((name) => [name, label(name)]));
  // The source may be such a result itself: its track is left out, or they pile up, "Le soleil (drums) (bass)".
  let base = title.trim();
  for (let end = / *\(([^()]*)\)$/.exec(base); end && end[1].split(',').every((name) => isTrack.has(name.trim())); end = / *\(([^()]*)\)$/.exec(base)) {
    base = base.slice(0, end.index);
  }
  if (!tracks) return title;
  return base ? `${base} (${tracks})` : tracks;
}

/** The seed of the job `index` of a click: the user's for the first, a new random one for the others (-1: random). */
export function jobSeed(randomSeed: boolean, seed: number, index: number, random: () => number = Math.random): number {
  if (randomSeed) return -1;
  return index === 0 ? seed : Math.floor(random() * 4294967295);
}

/** The rest of the panel's state the request reads, besides the generation settings. */
export interface PayloadState extends GenerationSettings {
  selectedModel: string;
  turboActive: boolean;
  activeLmModel: string;
  lmBackend: 'pt' | 'vllm';
  lmModel: string;
  openrouterModel: string | null;
  useAiCover: boolean;
  songDescription: string;
  randomSeed: boolean;
  referenceAudioUrl: string;
  sourceAudioUrl: string;
  referenceAudioTitle: string;
  sourceAudioTitle: string;
  sourceDuration: number;
  audioCodes: string;
  audioMode: AudioModeId;
  taskType: string;
  /** Extend: the overlap kept from the source and the seconds added (null outside Extend). */
  outpaint: { overlap: number; added: number } | null;
  repaintingStart: number;
  repaintingEnd: number;
  loraLoaded: boolean;
}

export interface JobSlot {
  /** Position of this job in the click (0 for the first) and number of jobs of the click. */
  index: number;
  count: number;
  seed: number;
  /** The placeholder card of this job, promoted by App.tsx instead of adding a second one. */
  tempId?: string;
}

export function buildGenerationPayload(state: PayloadState, fields: SongFields, job: JobSlot): GenerationParams {
  const {
    selectedModel, instrumental, vocalGender, inferenceSteps, guidanceScale, batchSize, randomSeed, activeLmModel, thinking,
    openrouterModel, useAiCover, songDescription, enhance, audioFormat, inferMethod, lmBackend, lmModel, shift,
    lmTemperature, lmCfgScale, lmTopK, lmTopP, lmNegativePrompt, referenceAudioUrl, sourceAudioUrl,
    referenceAudioTitle, sourceAudioTitle, audioCodes, outpaint, taskType, sourceDuration, repaintingStart,
    repaintingEnd, audioCoverStrength, coverNoiseStrength, useAdg, cfgIntervalStart, cfgIntervalEnd, customTimesteps,
    useCotMetas, useCotCaption, useCotLanguage, autogen, constrainedDecodingDebug, allowLmBatch, getScores, getLrc,
    scoreScale, lmBatchChunkSize, mixWithSource, mixStemLevel, trackName, completeTrackClasses, isFormatCaption,
    samplerMode, schedulerType, dcwEnabled, turboActive, dcwMode, dcwScaler, dcwHighScaler, dcwWavelet,
    retakeEnabled, retakeSeed, retakeVariance, flowEditMorph, audioMode, flowEditSourceCaption, flowEditSourceLyrics,
    flowEditNMin, flowEditNMax, flowEditNAvg, mp3Bitrate, mp3SampleRate, fadeInDuration, fadeOutDuration,
    repaintStrength, loraLoaded,
  } = state;
  const {
    effTitle, effLanguage, effBpm, effKeyScale, effTimeSig, effDuration, effCoverPrompt, effLyrics, styleWithGender,
    finalLyrics, finalStyle,
  } = fields;
  return {
    _tempId: job.tempId,
    customMode: true,
    prompt: finalLyrics,
    lyrics: finalLyrics,
    style: finalStyle,
    title: job.count > 1 ? `${effTitle} (${job.index + 1})` : effTitle,
    ditModel: selectedModel,
    instrumental,
    vocalLanguage: effLanguage,
    // The engine gets the gender inside the style (songFields); kept with the song so Reuse sets the selector back.
    vocalGender: vocalGender || undefined,
    bpm: effBpm,
    keyScale: effKeyScale,
    timeSignature: effTimeSig,
    duration: effDuration,
    inferenceSteps,
    guidanceScale,
    batchSize,
    randomSeed: randomSeed || job.index > 0,
    seed: job.seed,
    thinking: !activeLmModel ? false : thinking,
    // Chosen by the caller (CreatePanel reads it from llmStorage at the click: React state could lag).
    openrouterModel,
    // Local AI cover — the backend makes it once the audio is done (see app/server/src/routes/generate.ts).
    // Prefer the LLM-tailored cover prompt (visual sentences derived from the lyrics) when available; fall back
    // to a keyword-based prompt assembled from caption/topic.
    cover: useAiCover ? {
      ai: true,
      seedMode: 'song' as const,
      prompt: effCoverPrompt || buildCoverPrompt({
        title: effTitle,
        caption: styleWithGender,
        topic: songDescription,
        language: effLanguage,
        instrumental,
        lyrics: instrumental ? '' : effLyrics,
      }),
    } : { ai: false },
    // Like thinking: without a language model loaded, Enhance does nothing (and the server would count on it).
    enhance: !activeLmModel ? false : enhance,
    audioFormat,
    inferMethod,
    lmBackend,
    lmModel,
    shift,
    lmTemperature,
    lmCfgScale,
    lmTopK,
    lmTopP,
    lmNegativePrompt,
    referenceAudioUrl: referenceAudioUrl.trim() || undefined,
    sourceAudioUrl: sourceAudioUrl.trim() || undefined,
    referenceAudioTitle: referenceAudioTitle.trim() || undefined,
    sourceAudioTitle: sourceAudioTitle.trim() || undefined,
    audioCodes: audioCodes.trim() || undefined,
    // Documentees uniquement pour repaint/lego (INFERENCE.md). Lego n'est
    // pas atteignable depuis cette UI (absent de AUDIO_MODE_MAP), donc
    // repaint est la seule tache concernee. Neutralisees ailleurs pour
    // eviter qu'une valeur laissee par un test Repaint precedent
    // n'atteigne une autre tache — meme motif que audioCoverStrength /
    // coverNoiseStrength ci-dessous. Champs visibles en permanence dans
    // RepaintSettings (contrairement a Force/Fidelite masques), donc
    // risque moindre, mais meme incoherence de fond.
    repaintingStart: outpaint && taskType === 'repaint' ? Math.max(0, sourceDuration - outpaint.overlap)
      : taskType === 'repaint' || taskType === 'lego' ? repaintingStart : undefined,
    repaintingEnd: outpaint && taskType === 'repaint' ? sourceDuration + outpaint.added
      : taskType === 'repaint' || taskType === 'lego' ? repaintingEnd : undefined,
    // L'instruction n'est plus un champ de l'interface : le serveur choisit celle qui convient a la tache (acestep.ts).
    instruction: undefined,
    // Non documentees pour Repaint (absentes de l'exemple de payload
    // repaint dans INFERENCE.md) et masquees dans l'UI pour ce mode —
    // voir TROUBLESHOOTING #23 : un controle masque doit aussi cesser
    // d'etre envoye, sinon sa valeur heritee d'un mode precedent
    // (Cover, Inspiration) reste active de facon invisible.
    audioCoverStrength: taskType === 'repaint' || isTrackTask(taskType) ? undefined : audioCoverStrength,
    coverNoiseStrength: taskType === 'repaint' || isTrackTask(taskType) ? undefined : coverNoiseStrength,
    taskType,
    useAdg,
    cfgIntervalStart,
    cfgIntervalEnd,
    customTimesteps: customTimesteps.trim() || undefined,
    useCotMetas,
    useCotCaption,
    useCotLanguage,
    autogen,
    constrainedDecodingDebug,
    allowLmBatch,
    getScores,
    // Lyric timing needs words to sing: never for an instrumental (the engine used to fail on it).
    getLrc: getLrc && !instrumental && hasSungLyrics(effLyrics),
    scoreScale,
    lmBatchChunkSize,
    mixWithSource: (taskType === 'lego' || taskType === 'complete') ? mixWithSource : undefined,
    mixStemLevel: (taskType === 'lego' || taskType === 'complete') ? mixStemLevel : undefined,
    trackName: (taskType === 'lego' || taskType === 'extract') ? (trackName.trim() || undefined) : undefined,
    completeTrackClasses: taskType !== 'complete' ? undefined : (() => {
      const parsed = completeTrackClasses
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      return parsed.length ? parsed : undefined;
    })(),
    isFormatCaption,
    samplerMode,
    schedulerType,
    // DCW deforme le son hors turbo : jamais envoye actif sur base/SFT, meme si un
    // ancien reglage sauvegarde l'avait laisse a true (le bloc est masque hors turbo).
    dcwEnabled: dcwEnabled && turboActive,
    dcwMode,
    dcwScaler,
    dcwHighScaler,
    dcwWavelet,
    retakeSeed: retakeEnabled ? (Number(retakeSeed) || -1) : -1,
    retakeVariance: retakeEnabled ? retakeVariance : 0,
    // Le flow-edit a besoin d'un audio source : jamais envoye actif hors du mode Cover (le panneau y est masque).
    flowEditMorph: flowEditMorph && audioMode === 'cover' && !!sourceAudioUrl.trim(),
    flowEditSourceCaption,
    flowEditSourceLyrics,
    flowEditNMin,
    flowEditNMax,
    flowEditNAvg,
    mp3Bitrate,
    mp3SampleRate,
    fadeInDuration: fadeInDuration > 0 ? fadeInDuration : undefined,
    fadeOutDuration: fadeOutDuration > 0 ? fadeOutDuration : undefined,
    // Le moteur n'a que trois modes qui ne sont que des paliers de la force :
    // 0 = conservateur, 1 = agressif, entre les deux = equilibre (comme l'UI Gradio).
    repaintMode: taskType === 'repaint'
      ? (repaintStrength <= 0 ? 'conservative' : repaintStrength >= 1 ? 'aggressive' : 'balanced')
      : undefined,
    repaintStrength: taskType === 'repaint' ? repaintStrength : undefined,
    loraLoaded,
  };
}
