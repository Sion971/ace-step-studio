# CreatePanel.tsx — cartographie

*Actualisé le 3 décembre 2026, après les cinq étapes de la revue externe
(1er–3 décembre), les trois suites (bloc audio, derniers réglages dans
l'objet de réglages, modèle et modèle de langue dans leurs hooks) et deux
rangements : la tâche audio dans `useAudioSource`, les indicateurs du pré-vol
dans `useGenerateClick`. Mesures refaites le 28 décembre. Le relevé précédent datait du 17 août.*

## Mesures

| indicateur | aujourd'hui | 17 août 2026 | repère sain |
|---|---|---|---|
| lignes | **1 244** | 4 074 | < 300 |
| déclarations `useState` | **16** (+ 1 objet de 63 réglages) | 126 | 5–15 |
| `useEffect` | 12 | 22 | 2–5 |
| `useRef` | 11 | 30 | 1–3 |
| `useCallback` | 5 | 10 | — |
| props | 16 | 14 | 3–7 |

*Méthode de comptage :* déclarations réelles (`const [x, setX] = useState`,
`= useRef`, `useEffect(`), pas les occurrences du mot.

Le fichier se partage en deux moitiés : **la logique** (états, effets, appels
au serveur, environ l. 1–700) et **le rendu** (l. 701 → fin, environ 530
lignes). Ce qui reste de logique tient surtout aux réglages d'un modèle
(`applyModelDefaults`), à la restauration (fichier, Réutiliser) et à la
préparation de la requête : le rendu pèse désormais autant qu'elle.

---

## Ce qui vit hors du panneau

### Réglages et requête (logique sans affichage)

| module | rôle |
|---|---|
| `utils/generationSettings.ts` | la table des 63 réglages de génération : défauts, chemin vers le serveur, vers une chanson (Reuse), vers un fichier de paramètres, réglages propres au modèle, valeurs permises des réglages à liste fermée. Seuls les fondus et l'interrupteur de nouvelle prise n'ont aucun chemin (préférence de séance ; l'interrupteur suit la variance) |
| `useGenerationSettings.ts` | ces 63 réglages en **un seul objet d'état**, chacun avec son setter (`setBpm`…) et `apply` pour tout restaurer d'un coup |
| `generationPayload.ts` | la requête envoyée au serveur (`buildGenerationPayload`), le choix style/paroles/titre (`songFields`), la graine par tâche (`jobSeed`) |
| `useGenerateClick.ts` | le clic sur Créer : garde, compteur N/10 et cartes provisoires, pré-vol OpenRouter ou local un clic à la fois, une soumission par tâche ; ce que le dernier pré-vol laisse à dire sous le bouton (`preflightFailed`, `localPreflightFailed`) |
| `useAiAssist.ts` | les boutons IA Générer et Mettre en forme des champs Style et Paroles (OpenRouter en flux, sinon le modèle de langue local) |
| `useAudioSource.ts` | l'audio chargé : emplacement unique, modes, envoi, glisser-déposer, bibliothèque ; la tâche qu'il fixe pour le moteur (`taskType`), la région de la forme d'onde (`repaintingStart` / `End`) et les codes audio |
| `useEngineModel.ts` | le moteur vu du panneau : le modèle affiché, le changement de modèle en cours, l'état du moteur (lu toutes les 2 s par `services/engineStatus.ts`, pour toute la page), les modèles proposés (relus après chaque génération), la durée maximale (selon le LM chargé). Quand le moteur tourne un autre modèle, il appelle le `selectModel` du panneau, qui apporte les réglages de ce modèle |
| `useLmState.ts` | le modèle de langue : celui choisi (`lmModel`, `lmBackend`), celui chargé (`activeLmModel`), ceux sur le disque, OpenRouter à sa place, « Appliquer les réglages du LM ». Le sondage lui passe ce qu'il apprend (`syncFromEngine`) ; un LM de chanson réutilisée est gardé jusqu'à l'application (`keepUntilApplied`) |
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

Les 16 `useState`, par famille (tous lus par le rendu ou par la requête) :

| famille | états | piste |
|---|---|---|
| contenu | `songDescription`, `lyrics`, `style`, `title` (+ historiques d'annulation) | reste au parent : tout le monde les lit |
| vue | `createView`, `showAdvanced`, `showLmParams` | reste |
| graine | `randomSeed`, `seed` | restent : leur propre logique (graine par tâche, `jobSeed`, tirage à la bascule) |
| OpenRouter | `lastOpenRouterModelId` | reste : lu par le pré-vol et la requête |
| modèle | `reuseModelChoice`, `requestedModel`, `loraLoaded` | restent : le choix Charger / Garder de Réutiliser, la demande passée au menu, l'état du LoRA |
| pochette IA | `useAiCover` | reste : préférence gardée dans le navigateur (`aiCoverStorage`), ni chanson ni serveur |
| analyse | `analysisTarget`, `analysisAuto` | reste (dialogue) |

---

## Repères dans le fichier

| bloc | ligne approximative |
|---|---|
| contenu et historiques d'annulation | 129 – 175 |
| réglages (`useGenerationSettings`) | 176 |
| `useLmState` | 213 |
| `useEngineModel` | 276 |
| `useAudioSource` | 300 |
| `applyModelDefaults` / `selectModel` | 332 – 390 |
| restauration : fichier de paramètres, chanson (Reuse) | ~411 – 490 |
| préparation de la requête, `useGenerateClick` | 629 – 700 |
| rendu (`return`) | 701 |
| `<ModelMenu />`, `<CreateModeSwitch />` | 744 – 780 |
| `<AudioSlot />` | 870 |
| `<LyricsField />`, `<VocalSettings />`, LRC, `<StyleField />` | 902 – 980 |
| titre | ~981 |
| `<LoraPanel />`, `<AdvancedSettings />` | 1086 – 1140 |

Ces numéros bougent à chaque modification : des repères, pas des adresses.

---

## Suite possible, par risque croissant

1. ~~**Réglages restants dans l'objet**~~ — fait le 3 décembre : 20 réglages
   (guidage, CoT et options LM, piste et mix, fondus, nouvelle prise). Réutiliser
   les restaure désormais (sauf les fondus, préférence de séance), un fichier de
   paramètres lit ceux que le moteur nomme, et le genre de la voix, qui avait
   un chemin vers la chanson sans être ni envoyé ni gardé, l'est maintenant.
2. ~~**Bloc audio en composant**~~ — fait le 3 décembre (`AudioSlot.tsx`).
3. ~~**`useLmState`** et **`useEngineModel`**~~ — fait le 3 décembre. Les
   tests de panneau d'abord (`engineSync.panel.test.tsx`, 6 cas, chacun mis
   en échec par une panne volontaire du code d'origine), puis le déplacement :
   les mêmes tests passent, et les mêmes pannes faites dans les hooks les font
   toujours échouer.

Les trois suites sont faites, et les deux rangements qui restaient aussi
(la tâche audio dans `useAudioSource`, les indicateurs du pré-vol dans
`useGenerateClick`, avec `audioTask.panel.test.tsx` et deux cas de pré-vol
OpenRouter écrits avant). Le panneau est passé de 4 074 à 1 234 lignes et
de 126 à 16 `useState`, et chaque morceau sorti a ses tests. Ce qui reste
est l'assemblage lui-même : le contenu, la vue, la graine, Réutiliser.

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
déménage. Pour les 63 réglages, la table de `utils/generationSettings.ts` en
fait une seule déclaration ; pour les autres, vérifier `settingsFromSong` et
les effets de restauration du panneau (TROUBLESHOOTING §15).

**Un gestionnaire d'état global (Redux, Zustand).** Le problème était la
concentration, pas la nature de l'état ; les hooks et l'objet de réglages ont
suffi.
