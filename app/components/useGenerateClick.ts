// The click on Create, out of CreatePanel: what happens between the click and the server taking each job.
//   - a guard (a description that cannot be used, a Cover without source, a per-track task without what it needs);
//   - the N/10 counter and one placeholder card per job, at once, before any pre-flight;
//   - the pre-flight, OpenRouter or the local language model, one click at a time (a FIFO chain) and after the jobs
//     already running, with its cancel button and its timeout;
//   - one submission per job, each waiting for the server to take the previous one, so the songs come out in order;
//   - the release of every slot and card on a failure.
// The request itself is built by the panel (prepareRequest, see generationPayload.ts) once the draft is known.
import { useRef, useState } from 'react';
import type { GenerationParams, Song } from '../types';
import type { SongDraft } from '../services/llm/types';
import { OpenRouterProvider } from '../services/llm/openrouter';
import { generateApi } from '../services/api';
import { lmLanguage, sampleToDraft } from '../services/localDraft';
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

/** The click handler, and what the last click's pre-flight left to say (shown under the Create button). */
export interface GenerateClick {
  handleGenerate: () => Promise<void>;
  /** OpenRouter did not answer: the song was generated without its lyrics. */
  preflightFailed: boolean;
  /** The local language model could not expand the description (generated without it, or nothing started). */
  localPreflightFailed: boolean;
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
    thinking, lmTemperature, lmTopK, lmTopP, setLastOpenRouterModelId,
    prepareRequest, onGenerate, incrementPendingClicks, decrementPendingClicks, createTempSongForClick,
    removeTempSongForClick, updateTempSongForClick, registerPreflightAbort, unregisterPreflightAbort,
    waitForJobsToDrain,
  } = options;

  // Vrai quand le dernier clic a genere malgre un pre-vol en echec : les
  // paroles manqueront. Sans ce signal, l'echec n'apparaissait que dans la
  // console du navigateur. Each click starts by clearing both.
  const [preflightFailed, setPreflightFailed] = useState(false);
  const [localPreflightFailed, setLocalPreflightFailed] = useState(false);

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

    setPreflightFailed(false);
    setLocalPreflightFailed(false);
    // Ordre des remises au serveur : le brouillon du clic suivant attend que celui-ci ait lance sa generation (voir handoffBarrier.ts).
    const handoff = handoffBarrierRef.current.enter();
    const slotsClaimed = bulkCount;
    incrementPendingClicks?.(slotsClaimed);
    // Create a visible placeholder card per bulk variant — instant feedback.
    const tempIds: string[] = [];
    if (createTempSongForClick) {
      const previewBase = (title || style || lyrics || songDescription || 'Track').slice(0, 60);
      for (let i = 0; i < slotsClaimed; i++) {
        const preview = slotsClaimed > 1 ? `${previewBase} (${i + 1})` : previewBase;
        tempIds.push(createTempSongForClick(preview, selectedModel));
      }
    }
    let claimedSlotsRemaining = slotsClaimed;
    const releaseClaimedSlots = () => {
      if (claimedSlotsRemaining > 0) {
        decrementPendingClicks?.(claimedSlotsRemaining);
        // Remove any placeholder cards that never got promoted to real jobs.
        if (removeTempSongForClick) tempIds.forEach(id => removeTempSongForClick(id));
        claimedSlotsRemaining = 0;
      }
    };
    try {
    // Description + OpenRouter ON + paroles vides = pre-vol : demande a OR
    // de developper la description en caption/paroles/metadata, remplit les
    // memes champs qu'une saisie manuelle aurait rempli.
    //
    // SEQUENTIAL queue: bulk clicks chain through llmPreflightQueueRef. Each
    // click also waits for waitForJobsToDrain() — the previous track's full
    // pipeline (LLM + audio + cover) must be done before the next click's LLM
    // even starts. This matches the user's "queue" mental model.
    //
    // CRITICAL: this MUST NOT use the shared `orHook` singleton — that hook is
    // single-flight and would conflict with explicit AI-Generate buttons.
    // We spawn a fresh OpenRouterProvider per click instead.
    // Pré-vol : style ET paroles vides + une description à développer.
    // Voir `preflightWillRun` plus haut pour le raisonnement.
    if (preflightWillRun) {
      // CRITICAL: `.catch(() => null)` BEFORE `.then` is the chain firewall —
      // it absorbs any rejection from the previous chain step so the FIFO
      // ref stays usable. Without it, one bad pre-flight permanently rejects
      // the chain and every future click inherits the rejection (LLM never
      // runs until reload).
      llmPreflightQueueRef.current = llmPreflightQueueRef.current.catch(() => null).then(async () => {
        if (waitForJobsToDrain) {
          try { await waitForJobsToDrain(); } catch { /* drain failures don't block our turn */ }
        }
        // Promote the placeholder card(s) — connecting to OpenRouter.
        // Stage gets refined as the OR stream progresses (see onEvent below):
        //   stageOpenRouterConnecting → stageOpenRouterStreaming → stageOpenRouterFinalizing
        // so the user sees concrete progress instead of a single static label.
        if (updateTempSongForClick) {
          tempIds.forEach(id => updateTempSongForClick(id, { stage: 'stageOpenRouterConnecting' }));
        }
        const ac = new AbortController();
        // Hard timeout — OpenRouter sometimes hangs (rate-limit, model
        // outage, network drop) and the user is left with a stuck card
        // and no way out. 90 s is generous for any thinking model + buffer
        // for streaming response; longer than that means the call is
        // effectively dead. AbortController.abort() drops the fetch and
        // throws AbortError out of client.generate(), which we catch below.
        const timeoutId = setTimeout(() => ac.abort(), 90_000);
        // Register so the user-facing cancel button (SongList row + Cancel-all)
        // can abort the in-flight HTTP request. We register against the FIRST
        // tempId of the bulk batch — if the user cancels we abort the whole
        // batch (Promise rejects → all tempIds get released together).
        if (tempIds[0] && registerPreflightAbort) {
          registerPreflightAbort(tempIds[0], ac);
        }
        try {
          const client = new OpenRouterProvider();
          return await client.generate(
            {
              topic: songDescription,
              primary: 'lyrics',
              language: vocalLanguage || 'en',
              instrumental,
              durationSec: duration > 0 ? duration : undefined,
              thinking,
            },
            {
              signal: ac.signal,
              onEvent: (ev) => {
                // Refine stage labels based on stream progress so the user
                // sees concrete state transitions: firstChunk = response is
                // arriving (model started generating), streamDone = stream
                // closed and we're parsing the JSON / validating fields.
                if (!updateTempSongForClick) return;
                if (ev.type === 'firstChunk') {
                  tempIds.forEach(id => updateTempSongForClick(id, { stage: 'stageOpenRouterStreaming' }));
                } else if (ev.type === 'streamDone') {
                  tempIds.forEach(id => updateTempSongForClick(id, { stage: 'stageOpenRouterFinalizing' }));
                }
              },
            },
          );
        } catch (e: any) {
          if (e?.name === 'AbortError' || ac.signal.aborted) {
            // Either user-clicked-cancel or our 90 s timeout fired. Either
            // way the chain step bails — the catch in the awaiting block
            // below releases slots and removes the placeholder card.
            console.warn('[Pré-vol OR] pre-flight aborted (cancel or timeout)');
          } else {
            console.error('[Pré-vol OR] pre-flight failed:', e);
          }
          return null;
        } finally {
          clearTimeout(timeoutId);
          if (tempIds[0] && unregisterPreflightAbort) {
            unregisterPreflightAbort(tempIds[0]);
          }
        }
      });
      try {
        perClickDraft = await llmPreflightQueueRef.current;
        // Echec du pre-vol (cle OpenRouter refusee, delai depasse, modele
        // indisponible…). On n'abandonne que si rien d'autre ne peut porter la
        // requete — sinon on genere sans les paroles plutot que de ne rien
        // faire, ce qui laissait l'utilisateur devant un bouton sans effet.
        if (!perClickDraft) {
          if (!payloadValidWithoutDraft) { releaseClaimedSlots(); return; }
          setPreflightFailed(true);
        }
        // Stamp the model id used for this song — `orHook` only updates this
        // for the explicit AI buttons, not this pre-vol, so without this
        // `params.openrouterModel` would always be null for pre-vol
        // generations and the song-row badge tooltip would be empty.
        const orModelId = llmStorage.getOpenRouter().model;
        if (orModelId) setLastOpenRouterModelId(orModelId);
      } catch (e) {
        console.error('[Pré-vol OR] queued pre-flight failed:', e);
        if (!payloadValidWithoutDraft) { releaseClaimedSlots(); return; }
        setPreflightFailed(true);
        perClickDraft = null;
      }
    }

    // Pre-vol LOCAL : pas d'OpenRouter, mais le LM du moteur est charge. Meme
    // chaine FIFO que le pre-vol OpenRouter (un brouillon a la fois, apres la
    // fin des jobs en cours : le LM et la generation se partagent le GPU).
    else if (localPreflightWillRun && token) {
      // L'utilisateur peut annuler (ac.abort) ou le delai peut expirer (timedOut) : seule l'annulation doit empecher le morceau de partir.
      const ac = new AbortController();
      let timedOut = false;
      // Declare l'annulation DES LE CLIC, pas une fois arrive a son tour : sinon « Tout annuler » ou l'annulation d'une carte
      // ne pouvait rien pour un clic encore en file, qui se lancait quand meme apres.
      if (tempIds[0] && registerPreflightAbort) registerPreflightAbort(tempIds[0], ac);
      llmPreflightQueueRef.current = llmPreflightQueueRef.current.catch(() => null).then(async () => {
        await handoff.previous; // le clic precedent a remis sa generation au serveur
        if (waitForJobsToDrain) {
          try { await waitForJobsToDrain(); } catch { /* drain failures don't block our turn */ }
        }
        if (ac.signal.aborted) return null; // annule pendant l'attente : le LM ne demarre pas
        if (updateTempSongForClick) {
          tempIds.forEach(id => updateTempSongForClick(id, { stage: 'stageLocalLm' }));
        }
        // L'appel au moteur ne sait pas s'interrompre : on arrete d'ATTENDRE
        // (annulation de l'utilisateur ou delai de 3 min) ; le LM finit seul.
        const giveUp = new Promise<never>((_, reject) => {
          const timer = setTimeout(() => { timedOut = true; ac.abort(); }, 180_000);
          ac.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('aborted', 'AbortError')); });
        });
        giveUp.catch(() => undefined);
        try {
          const sample = await Promise.race([
            generateApi.createSample({
              query: songDescription,
              instrumental,
              vocalLanguage: lmLanguage(vocalLanguage),
              lmTemperature,
              lmTopK: lmTopK > 0 ? lmTopK : undefined,
              lmTopP,
            }, token),
            giveUp,
          ]);
          return sampleToDraft(sample, songDescription);
        } catch (e: any) {
          if (e?.name === 'AbortError' || ac.signal.aborted) console.warn('[Pré-vol LM] aborted (cancel or timeout)');
          else console.error('[Pré-vol LM] failed:', e);
          return null;
        }
      });
      try {
        perClickDraft = await llmPreflightQueueRef.current;
      } catch (e) {
        console.error('[Pré-vol LM] queued pre-flight failed:', e);
        perClickDraft = null;
      } finally {
        if (tempIds[0] && unregisterPreflightAbort) unregisterPreflightAbort(tempIds[0]);
      }
      // Annule par l'utilisateur (carte retiree, « Tout annuler ») : on ne genere rien, meme si un style ou des paroles etaient saisis.
      if (ac.signal.aborted && !timedOut) { releaseClaimedSlots(); return; }
      if (!perClickDraft) {
        setLocalPreflightFailed(true);
        if (!payloadValidWithoutDraft) { releaseClaimedSlots(); return; }
      }
    }

    // Charge utile unique depuis la suppression du mode Simple.
    const d = perClickDraft;
    const requestFor = prepareRequest(d);

    // Reset bulk count as soon as the batch is decided (the loop below reads the `bulkCount` of this
    // render, and it now waits for each submission, so a second click must not see the old value).
    if (bulkCount > 1) {
      setBulkCount(1);
    }

    // Bulk generation: loop bulkCount times
    for (let i = 0; i < bulkCount; i++) {
      // Charge utile unique : tous les paramètres configurés par l'utilisateur.
      // Pass the pre-created placeholder tempId so App.tsx promotes it instead
      // of creating a duplicate card.
      const tempIdForThisJob = tempIds[i];
      // Un envoi à la fois, dans l'ordre : chaque appel attend que le serveur ait accepté la demande
      // (il ne l'attend PAS jusqu'à la fin de la génération). Lancés tous ensemble, les envois se
      // doublaient (limite de connexions du navigateur, requêtes en parallèle côté serveur) et le moteur
      // recevait « (1), (2), (10), (9), (3)… » : les morceaux sortaient dans le désordre.
      try {
        await onGenerate(requestFor({
          index: i, count: bulkCount, tempId: tempIdForThisJob,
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
        // Nettoyage PAR JOB, pas releaseClaimedSlots() : cette boucle peut
        // tourner bulkCount fois, et un seul appel en echec ne doit pas
        // supprimer les cartes des autres jobs du meme lot, potentiellement
        // deja reussis.
        console.error('[CreatePanel] onGenerate a echoue silencieusement :', e);
        decrementPendingClicks?.(1);
        if (removeTempSongForClick) removeTempSongForClick(tempIdForThisJob);
      }
    }

    // Don't reset BPM/Key/Duration — user's manual values should persist.
    // Auto (0/'') means the model picks, manual values stay as set.
    } catch (e) {
      // Hard failure inside handleGenerate (rare — pre-flight already has its
      // own catch). Release every slot we claimed so the badge doesn't stick.
      console.error('handleGenerate crashed:', e);
      releaseClaimedSlots();
    } finally {
      handoff.done(); // quelle que soit la sortie : succes, annulation, echec
    }
    // NOTE: success path does NOT release here. Each onGenerate call hands
    // off a slot to the active counter inside App.tsx (decrementPendingClicks
    // after beginPollingJob). Releasing here would cause a 1→0→1 blink while
    // the POST is still in flight.
  };

  return { handleGenerate, preflightFailed, localPreflightFailed };
}
