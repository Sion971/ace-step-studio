// The click on Create, out of CreatePanel: what happens between the click and the server taking each job.
//   - a guard (a description that cannot be used, a Cover without source, a per-track task without what it needs);
//   - the N/10 counter and one placeholder card per job, at once, before any pre-flight;
//   - the pre-flight, OpenRouter or the local language model, one click at a time (a FIFO chain) and after the jobs
//     already running (writeFirst: the same wait, cancel and timeout for both);
//   - the cancel, card by card, from the click until the server knows the job: a cancelled song is not sent, and the
//     lyrics stop being written once every card of the click is cancelled;
//   - one submission per job, each waiting for the server to take the previous one, so the songs come out in order;
//   - the release of every slot and card on a failure.
// The request itself is built by the panel (prepareRequest, see generationPayload.ts) once the draft is known.
import { useRef, useState } from 'react';
import type { GenerationParams, Song } from '../types';
import type { SongDraft } from '../services/llm/types';
import { OpenRouterProvider } from '../services/llm/openrouter';
import { generateApi } from '../services/api';
import { bpmFromText, lmLanguage, sampleToDraft } from '../services/localDraft';
import { llmStorage } from '../services/llm/storage';
import { createHandoffBarrier } from '../services/handoffBarrier';
import { jobSeed, type JobSlot } from './generationPayload';

export interface GenerateClickOptions {
  /** A reason not to start, already shown under the field it concerns. */
  blocked: boolean;
  preflightWillRun: boolean;
  localPreflightWillRun: boolean;
  /** The request can leave without a draft (the user typed a style or lyrics): a failed pre-flight does not stop it. */
  payloadValidWithoutDraft: boolean;
  token: string | null;
  bulkCount: number;
  setBulkCount: (n: number) => void;
  randomSeed: boolean;
  seed: number;
  title: string;
  style: string;
  lyrics: string;
  songDescription: string;
  selectedModel: string;
  vocalLanguage: string;
  instrumental: boolean;
  duration: number;
  bpm: number;
  keyScale: string;
  timeSignature: string;
  thinking: boolean;
  lmTemperature: number;
  lmTopK: number;
  lmTopP: number;
  setLastOpenRouterModelId: (id: string | null) => void;
  prepareRequest: (draft: SongDraft | null) => (job: JobSlot) => GenerationParams;
  onGenerate: (params: GenerationParams) => void | Promise<void>;
  incrementPendingClicks?: (n?: number) => void;
  decrementPendingClicks?: (n?: number) => void;
  createTempSongForClick?: (descriptionPreview: string, ditModel?: string) => string;
  removeTempSongForClick?: (id: string) => void;
  updateTempSongForClick?: (id: string, patch: Partial<Song>) => void;
  registerPreflightAbort?: (id: string, ac: AbortController) => void;
  unregisterPreflightAbort?: (id: string) => void;
  waitForJobsToDrain?: () => Promise<void>;
}

/** What a failed pre-flight led to, noted at the click: the song made without its lyrics, or nothing started. The fields can change since. */
export type PreflightFailure = 'sent' | 'nothing' | null;

/** The click handler, and what the last click's pre-flight left to say (shown under the Create button). */
export interface GenerateClick {
  handleGenerate: () => Promise<void>;
  /** OpenRouter did not answer (generated without its lyrics, or nothing started). */
  preflightFailed: PreflightFailure;
  /** The local language model could not expand the description (generated without it, or nothing started). */
  localPreflightFailed: PreflightFailure;
}

export function useGenerateClick(options: GenerateClickOptions): GenerateClick {
  // FIFO queue for OR pre-flight LLM calls — bulk clicks chain through this
  // ref so the LLM hits one request at a time AND each click waits for the
  // previous track's full completion (audio + cover) before its own LLM
  // starts. The shared `orHook` singleton is reserved for explicit AI-buttons
  // (Generate/Format) whose streaming UI demands a single source of truth.
  const llmPreflightQueueRef = useRef<Promise<SongDraft | null>>(Promise.resolve(null));
  // Order of the submissions: the draft of the next click waits until this one has started its generation.
  const handoffBarrierRef = useRef(createHandoffBarrier());

  const {
    blocked, preflightWillRun, localPreflightWillRun, payloadValidWithoutDraft, token, bulkCount, setBulkCount,
    randomSeed, seed, title, style, lyrics, songDescription, selectedModel, vocalLanguage, instrumental, duration,
    bpm, keyScale, timeSignature, thinking, lmTemperature, lmTopK, lmTopP, setLastOpenRouterModelId,
    prepareRequest, onGenerate, incrementPendingClicks, decrementPendingClicks, createTempSongForClick,
    removeTempSongForClick, updateTempSongForClick, registerPreflightAbort, unregisterPreflightAbort,
    waitForJobsToDrain,
  } = options;

  // Vrai quand le dernier clic a genere malgre un pre-vol en echec : les
  // paroles manqueront. Sans ce signal, l'echec n'apparaissait que dans la
  // console du navigateur. Each click starts by clearing both.
  const [preflightFailed, setPreflightFailed] = useState<PreflightFailure>(null);
  const [localPreflightFailed, setLocalPreflightFailed] = useState<PreflightFailure>(null);

  const handleGenerate = async () => {
    // Per-click LLM draft from pre-flight (used to populate effStyle/effLyrics/etc
    // and the AI cover prompt). null = pre-flight either didn't run
    // (custom mode or local LM available) or failed (we'd have early-returned).
    // MUST be local to handleGenerate — declared at component-body scope, two
    // overlapping clicks within the same render would share the variable and
    // one would clobber the other's draft.
    let perClickDraft: SongDraft | null = null;

    // INSTANT visual feedback — bump the N/10 counter synchronously so the
    // user sees the click registered before LLM pre-flight kicks in. Each
    // bulk variant is its own slot in the badge (bulkCount=10 → +10).
    // The pending counter is handed off to the active counter inside
    // App.tsx after beginPollingJob registers each job — that keeps the
    // total continuous and avoids the 1→0→1 blink between pre-flight and
    // polling. Early-return / failure paths release the slot manually.
    // Echec previsible cote serveur : autant le dire ici plutot que de laisser
    // un 400 dans la console et une carte fantome dans la liste.
    // Le message est deja affiche en rouge sous la description ; ici on se
    // contente de ne pas partir, pour eviter le 400 et la carte fantome.
    if (blocked) return;

    setPreflightFailed(null);
    setLocalPreflightFailed(null);
    // Ordre des remises au serveur : le brouillon du clic suivant attend que celui-ci ait lance sa generation (voir handoffBarrier.ts).
    const handoff = handoffBarrierRef.current.enter();
    incrementPendingClicks?.(bulkCount);
    // One placeholder card per song, at once, each with its own cancel, registered from the click: a song that waits its turn can be
    // cancelled as well as one whose lyrics are being written.
    const previewBase = (title || style || lyrics || songDescription || 'Track').slice(0, 60);
    const cards = Array.from({ length: bulkCount }, (_, i) => {
      const id = createTempSongForClick?.(bulkCount > 1 ? `${previewBase} (${i + 1})` : previewBase, selectedModel);
      const cancel = new AbortController();
      if (id) registerPreflightAbort?.(id, cancel);
      return { id, cancel, isSent: false };
    });
    const isCancelled = (card: (typeof cards)[number]) => card.cancel.signal.aborted;
    // The songs still to send. A cancelled one is out of our hands: whoever cancelled it gave its place back and dealt with its card.
    const waiting = () => cards.filter((card) => !card.isSent && !isCancelled(card));
    const release = (released: typeof cards) => {
      if (released.length) decrementPendingClicks?.(released.length);
      released.forEach(({ id }) => { if (id) removeTempSongForClick?.(id); });
    };
    const showStage = (stage: string) => waiting().forEach(({ id }) => { if (id) updateTempSongForClick?.(id, { stage }); });

    /**
     * The lyrics written before the songs are sent, by OpenRouter or by the local model: one click at a time, once the one before has
     * sent its songs and the jobs running are done. null: not written (refused, too long, or cancelled: see waiting()).
     * CRITICAL: OpenRouter MUST NOT go through the shared `orHook`, which is single-flight and belongs to the AI buttons.
     */
    const writeFirst = (writer: string, stage: string, timeoutMs: number, write: (signal: AbortSignal) => Promise<SongDraft | null>) => {
      const writing = new AbortController(); // ended by the timeout, or once every card is cancelled
      cards.forEach(({ cancel }) => cancel.signal.addEventListener('abort', () => { if (!waiting().length) writing.abort(); }));
      const { signal } = writing;
      const turn = llmPreflightQueueRef.current.then(async () => {
        await handoff.previous;
        try { await waitForJobsToDrain?.(); } catch { /* drain failures don't block our turn */ }
        if (signal.aborted) return null; // cancelled while it waited: nothing starts
        showStage(stage);
        const timer = setTimeout(() => writing.abort(), timeoutMs);
        try {
          // The engine cannot be interrupted: we stop WAITING for it, and the model finishes alone.
          const givenUp = new Promise<never>((_, reject) => {
            signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          });
          return await Promise.race([write(signal), givenUp]);
        } catch (e) {
          if (signal.aborted) console.warn(`[Pré-vol ${writer}] aborted (cancel or timeout)`);
          else console.error(`[Pré-vol ${writer}] failed:`, e);
          return null; // never a rejection: it would stop every click behind this one
        } finally {
          clearTimeout(timer);
        }
      });
      llmPreflightQueueRef.current = turn;
      return turn;
    };

    try {
    // Pré-vol : style ET paroles vides + une description à développer (voir `preflightWillRun` dans CreatePanel).
    const isLocal = !preflightWillRun && localPreflightWillRun;
    // The lyrics are written for the tempo, key and time signature chosen, as for the length.
    const chosen = {
      bpm: (bpm > 0 ? bpm : bpmFromText(songDescription)) || undefined,
      keyScale: keyScale || undefined,
      timeSignature: timeSignature || undefined,
    };
    if (preflightWillRun) {
      // 90 s: generous for a thinking model; OpenRouter sometimes hangs, and the card with it.
      const written = await writeFirst('OR', 'stageOpenRouterConnecting', 90_000, (signal) => new OpenRouterProvider().generate(
        {
          topic: songDescription,
          primary: 'lyrics',
          language: vocalLanguage || 'en',
          instrumental,
          durationSec: duration > 0 ? duration : undefined,
          ...chosen,
          thinking,
        },
        {
          signal,
          onEvent: (ev) => {
            if (ev.type === 'firstChunk') showStage('stageOpenRouterStreaming');
            else if (ev.type === 'streamDone') showStage('stageOpenRouterFinalizing');
          },
        },
      ));
      // The engine is told the language the lyrics were asked in, unless the draft names its own.
      perClickDraft = written && { ...written, language: written.language || lmLanguage(vocalLanguage) };
    } else if (isLocal && token) {
      perClickDraft = await writeFirst('LM', 'stageLocalLm', 180_000, async () => sampleToDraft(await generateApi.createSample({
        query: songDescription,
        instrumental,
        vocalLanguage: lmLanguage(vocalLanguage),
        duration: duration > 0 ? duration : undefined,
        ...chosen,
        lmTemperature,
        lmTopK: lmTopK > 0 ? lmTopK : undefined,
        lmTopP,
      }, token), songDescription));
    }
    // Every song cancelled: nothing leaves, even with a style or lyrics typed.
    if (!waiting().length) return;
    if (!perClickDraft && (preflightWillRun || (isLocal && token))) {
      // Not written (key refused, too long, model down…): the songs are made without lyrics, unless nothing else can carry the request.
      (isLocal ? setLocalPreflightFailed : setPreflightFailed)(payloadValidWithoutDraft ? 'sent' : 'nothing');
      if (!payloadValidWithoutDraft) { release(waiting()); return; }
    }
    if (preflightWillRun) {
      // The model of this song, for its badge: `orHook` only notes it for the AI buttons.
      const orModelId = llmStorage.getOpenRouter().model;
      if (orModelId) setLastOpenRouterModelId(orModelId);
    }

    // Charge utile unique depuis la suppression du mode Simple.
    const d = perClickDraft;
    const requestFor = prepareRequest(d);

    // Reset bulk count as soon as the batch is decided (the loop below reads the `bulkCount` of this
    // render, and it now waits for each submission, so a second click must not see the old value).
    if (bulkCount > 1) {
      setBulkCount(1);
    }

    for (const [i, card] of cards.entries()) {
      if (isCancelled(card)) continue;
      card.isSent = true;
      // Charge utile unique : tous les paramètres configurés par l'utilisateur.
      // Pass the pre-created placeholder tempId so App.tsx promotes it instead
      // of creating a duplicate card.
      // Un envoi à la fois, dans l'ordre : chaque appel attend que le serveur ait accepté la demande
      // (il ne l'attend PAS jusqu'à la fin de la génération). Lancés tous ensemble, les envois se
      // doublaient (limite de connexions du navigateur, requêtes en parallèle côté serveur) et le moteur
      // recevait « (1), (2), (10), (9), (3)… » : les morceaux sortaient dans le désordre.
      try {
        await onGenerate(requestFor({
          index: i, count: bulkCount, tempId: card.id,
          // The first job takes the user's seed, the others a new random one (-1: random).
          seed: jobSeed(randomSeed, seed, i),
        }));
      } catch (e: unknown) {
        // onGenerate (App.tsx:handleGenerate) est async. Avant, elle etait appelee ici
        // sans await ni .catch — toute exception, meme dans son tout premier
        // bloc synchrone (avant son propre try/catch interne), devenait une
        // rejection de promesse JAMAIS interceptee : ni ici (pas d'await),
        // ni dans le catch interne d'App.tsx (qui ne demarre qu'apres la
        // verification d'auth + creation de la carte temporaire). Resultat :
        // aucun toast, aucune carte ajoutee, juste un "Uncaught (in
        // promise)" facile a manquer en console. Ce filet n'empeche pas le
        // bug de fond (a chercher dans App.tsx) mais garantit qu'on le VOIT.
        //
        // Nettoyage PAR JOB : cette boucle peut
        // tourner bulkCount fois, et un seul appel en echec ne doit pas
        // supprimer les cartes des autres jobs du meme lot, potentiellement
        // deja reussis.
        console.error('[CreatePanel] onGenerate a echoue silencieusement :', e);
        if (!isCancelled(card)) release([card]);
      }
    }

    // Don't reset BPM/Key/Duration — user's manual values should persist.
    // Auto (0/'') means the model picks, manual values stay as set.
    } catch (e) {
      // Rare (the writing has its own catch): the places not used are given back, so the badge doesn't stick.
      console.error('handleGenerate crashed:', e);
      release(waiting());
    } finally {
      cards.forEach(({ id }) => { if (id) unregisterPreflightAbort?.(id); });
      handoff.done(); // quelle que soit la sortie : succes, annulation, echec
    }
    // NOTE: success path does NOT release here. Each onGenerate call hands
    // off a slot to the active counter inside App.tsx (decrementPendingClicks
    // after beginPollingJob). Releasing here would cause a 1→0→1 blink while
    // the POST is still in flight.
  };

  return { handleGenerate, preflightFailed, localPreflightFailed };
}
