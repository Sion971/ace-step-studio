# CreatePanel.tsx — cartographie

*Actualisé le 3 décembre 2026, après les cinq étapes de la revue externe
(1er–3 décembre) et la sortie du bloc audio. Le relevé précédent datait du
17 août.*

## Mesures

| indicateur | aujourd'hui | 17 août 2026 | repère sain |
|---|---|---|---|
| lignes | **1 445** | 4 074 | < 300 |
| déclarations `useState` | **55** (+ 1 objet de 43 réglages) | 126 | 5–15 |
| `useEffect` | 19 | 22 | 2–5 |
| `useRef` | 15 | 30 | 1–3 |
| `useCallback` | 6 | 10 | — |
| props | 16 | 14 | 3–7 |

*Méthode de comptage :* déclarations réelles (`const [x, setX] = useState`,
`= useRef`, `useEffect(`), pas les occurrences du mot.

Le fichier se partage en deux moitiés : **la logique** (états, effets, appels
au serveur, environ l. 1–910) et **le rendu** (l. 912 → fin, environ 530
lignes). Le gros
du chemin restant vers une taille saine est dans la logique.

---

## Ce qui vit hors du panneau

### Réglages et requête (logique sans affichage)

| module | rôle |
|---|---|
| `utils/generationSettings.ts` | la table des 43 réglages de génération : défauts, chemin vers le serveur, vers une chanson (Reuse), vers un fichier de paramètres, réglages propres au modèle |
| `useGenerationSettings.ts` | ces 43 réglages en **un seul objet d'état**, chacun avec son setter (`setBpm`…) et `apply` pour tout restaurer d'un coup |
| `generationPayload.ts` | la requête envoyée au serveur (`buildGenerationPayload`), le choix style/paroles/titre (`songFields`), la graine par tâche (`jobSeed`) |
| `useGenerateClick.ts` | le clic sur Créer : garde, compteur N/10 et cartes provisoires, pré-vol OpenRouter ou local un clic à la fois, une soumission par tâche |
| `useAiAssist.ts` | les boutons IA Générer et Mettre en forme des champs Style et Paroles (OpenRouter en flux, sinon le modèle de langue local) |
| `useAudioSource.ts` | l'audio chargé : emplacement unique, modes, envoi, glisser-déposer, bibliothèque |
| `audioModes.ts`, `coverPrefill.ts`, `musicalOptions.ts` | tables et calculs purs autour de l'audio et des métadonnées |

### Affichage

| composant | contenu |
|---|---|
| `ModelMenu.tsx` | choix et chargement du modèle (`selectModel`, `requestedModel`) |
| `CreateModeSwitch.tsx` | bascule Simple / Personnalisé (une **vue** : même état, Simple laisse de côté style, paroles, titre et métadonnées) |
| `AudioSlot.tsx` | le bloc audio : emplacement unique et glisser-déposer, puis ce que chaque mode ajoute (vitesse, durée ajoutée par Extend, Appliquer de Crop, piste de Lego / Extract / Complete, flow-edit d'une Cover). Reçoit l'objet de `useAudioSource` tel quel (`audio`) ; les drapeaux de mode restent calculés dans le panneau, qui les lit aussi |
| `AudioModeHeader.tsx`, `AudioPlayerPanel.tsx`, `TrackPicker.tsx`, `FlowEditSettings.tsx` | les morceaux d'`AudioSlot` |
| `AudioLibraryModal.tsx` | la bibliothèque d'audios (fenêtre) |
| `LyricsField.tsx` | champ Paroles : instrumental, annuler, vider, poignée de redimensionnement (hauteur gardée dans `acestep_lyrics_height`) |
| `StyleField.tsx` | champ Style : Enhance, annuler, styles enregistrés, dé et 6 tags rapides |
| `AiFieldButtons.tsx` | la paire Générer / Mettre en forme commune aux deux champs (Stop avec OpenRouter) |
| `VocalSettings.tsx` | langue, voix, BPM, tonalité, mesure, durée |
| `SavedStylesButtons.tsx` | styles enregistrés et favori |
| `LoraPanel.tsx` | LoRA ; seul `loraLoaded` remonte |
| `AdvancedSettings.tsx` | le bloc replié « Réglages avancés » : fichier de paramètres, génération groupée, pas, guidage, shift, puis les panneaux ci-dessous |
| `GuidanceSettings.tsx`, `SamplingSettings.tsx`, `OutputSettings.tsx`, `LmSettings.tsx`, `UseOpenRouterToggle.tsx`, `UseAiCoverToggle.tsx`, `SeedSettings.tsx`, `LmParametersPanel.tsx`, `AudioTransformPanel.tsx`, `CotDebugToggles.tsx` | les panneaux des réglages avancés |
| `GenerationStatusPanel.tsx`, `AudioAnalysisDialog.tsx`, `VoiceRecorder.tsx` | état de génération, analyse d'un audio, micro |

`AdvancedSettings` reçoit les réglages de génération tels quels (`settings`,
`setters`) et les autres états en petits groupes (`guidance`, `lm`, `seed`,
`fades`, `lmParams`) : ses 26 props remplacent les quelque 70 que le bloc
passait à ses panneaux.

---

## Ce qui reste dans le panneau

Les 55 `useState`, par famille :

| famille | états | piste |
|---|---|---|
| contenu | `songDescription`, `lyrics`, `style`, `title` (+ historiques d'annulation) | reste au parent : tout le monde les lit |
| vue | `createView`, `showAdvanced`, `showLmParams` | reste |
| graine | `randomSeed`, `seed`, `retakeEnabled` | `retakeEnabled` pourrait rejoindre l'objet de réglages ; `seed` et `randomSeed` ont leur propre logique (graine par tâche, `jobSeed`) |
| modèle de langue | `lmBackend`, `lmModel`, `activeLmModel`, `useOpenRouter`, `lastOpenRouterModelId`, `lmOnDisk`, `lmApplyError`, `serverPollSeen` | **hook `useLmState`** : chargement, application, sondage du serveur |
| modèle DiT | `selectedModel`, `modelSwitchStatus`, `modelLoadingState`, `fetchedModels`, `reuseModelChoice`, `requestedModel`, `maxDurationWithLm`, `maxDurationWithoutLm`, `loraLoaded` | **hook `useModelState`** avec le sondage (l'effet de ~70 lignes) |
| CoT / options LM | `useCotMetas`, `useCotCaption`, `useCotLanguage`, `autogen`, `constrainedDecodingDebug`, `allowLmBatch`, `getScores`, `isFormatCaption`, `trackName`, `completeTrackClasses`, `scoreScale`, `lmBatchChunkSize` | candidats à `generationSettings` (déjà regroupés pour `CotDebugToggles`) |
| guidage | `cfgIntervalStart`, `cfgIntervalEnd`, `customTimesteps` | candidats à `generationSettings` |
| audio / tâche | `audioCodes`, `repaintingStart`, `repaintingEnd`, `taskType`, `mixWithSource`, `mixStemLevel` | rejoindre `useAudioSource` |
| sortie | `fadeInDuration`, `fadeOutDuration`, `useAiCover` | candidats à `generationSettings` |
| pré-vol | `preflightFailed`, `localPreflightFailed` | rejoindre `useGenerateClick` |
| analyse | `analysisTarget`, `analysisAuto` | reste (dialogue) |

---

## Repères dans le fichier

| bloc | ligne approximative |
|---|---|
| contenu et historiques d'annulation | 130 – 175 |
| réglages (`useGenerationSettings`) | 176 |
| états LM, CoT, audio, modèle | 195 – 420 |
| sondage du serveur et du modèle | ~340 – 400 |
| `applyModelDefaults` / `selectModel` | 455 – 530 |
| restauration : fichier de paramètres, chanson (Reuse) | ~534 – 640 |
| préparation de la requête, `useGenerateClick` | 838 – 910 |
| rendu (`return`) | 912 |
| `<ModelMenu />`, `<CreateModeSwitch />` | 955 – 990 |
| description du morceau | ~1020 |
| `<AudioSlot />` | 1081 |
| `<LyricsField />`, `<VocalSettings />`, LRC, `<StyleField />` | 1113 – 1190 |
| titre | ~1192 |
| `<LoraPanel />`, `<AdvancedSettings />` | 1297 – 1345 |

Ces numéros bougent à chaque modification : des repères, pas des adresses.

---

## Suite possible, par risque croissant

1. **Réglages restants dans l'objet** (CoT, guidage, fondus, pochette IA) :
   même méthode que l'étape 1, la table dit déjà comment chaque réglage va au
   serveur, à une chanson et à un fichier. Faible risque, une quinzaine
   d'états en moins.
2. ~~**Bloc audio en composant**~~ — fait le 3 décembre (`AudioSlot.tsx`).
3. **`useLmState`** et **`useModelState`** : les deux sondages et
   l'application des réglages LM. Plus couplé (le sondage restaure aussi des
   réglages, le pré-vol lit le LM actif) : à faire avec des tests de panneau
   comme `modelDefaults.panel.test.tsx` avant de déplacer.

Rien de tout cela ne presse : le panneau est passé de 4 074 à 1 445 lignes et
chaque morceau sorti a ses tests.

---

## Méthode par étape

1. Partir d'un arbre propre (le commit précédent est le filet).
2. Déplacer le code **tel quel** dans le nouveau module ; dans `CreatePanel`,
   remplacer le bloc par l'appel.
3. `npm run typecheck` : les erreurs listent exactement ce qui manque.
4. `npx vitest run` (tous les tests), puis `npx vite build`.
5. Tester dans l'interface ce que le bloc touche.
6. Un commit par étape.

## Ce qu'il ne faut PAS faire

**Toucher à la logique pendant l'extraction.** Déplacer et corriger en même
temps rend impossible de savoir quelle modification a cassé quoi. Extraire,
puis corriger dans un commit séparé (comme les deux corrections du mode Simple
du 2 décembre).

**Masquer un contrôle sans neutraliser sa valeur.** Un champ caché dont la
valeur part quand même dans la charge utile rend le réglage inatteignable sans
le rendre inoffensif (TROUBLESHOOTING §23, puis le mode Simple du 2 décembre).

**Oublier la restauration.** Un état restauré depuis une chanson (Reuse), le
serveur ou un fichier de paramètres doit garder sa restauration quand il
déménage. Pour les 43 réglages, la table de `utils/generationSettings.ts` en
fait une seule déclaration ; pour les autres, vérifier `settingsFromSong` et
les effets de restauration du panneau (TROUBLESHOOTING §15).

**Un gestionnaire d'état global (Redux, Zustand).** Le problème était la
concentration, pas la nature de l'état ; les hooks et l'objet de réglages ont
suffi.
