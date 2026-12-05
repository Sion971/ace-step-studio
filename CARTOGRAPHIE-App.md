# App.tsx — cartographie

*Établie le 4 décembre 2026, après le découpage d'`App.tsx` en hooks
(plan : `docs/superpowers/plans/2026-12-04-app-split.md`). Même méthode que
pour `CreatePanel.tsx` : un filet de tests sur l'`App` entier d'abord, puis
chaque groupe déplacé tel quel.*

## Mesures

| indicateur | aujourd'hui | avant le découpage | repère sain |
|---|---|---|---|
| lignes | **817** | 2 568 | < 300 |
| déclarations `useState` | **18** (dont 1 dans `useResizablePanel`) | 49 | 5–15 |
| `useEffect` | 3 | 21 | 2–5 |
| `useRef` | 1 | 14 | 1–3 |
| `useCallback` | 0 | 27 | — |

*Méthode de comptage :* déclarations réelles (`const [x, setX] = useState`,
`= useRef`, `useEffect(`), pas les occurrences du mot.

`App.tsx` n'est plus que l'endroit où les hooks se rejoignent et où la mise en
page est dessinée : environ 270 lignes de câblage et de petits gestionnaires,
puis le rendu (`renderContent()`, le choix de la page, environ 260 lignes ; la
mise en page et les fenêtres, environ 200 lignes).

## Les hooks, dans l'ordre où `App` les appelle

L'ordre compte : chaque hook reçoit ce que les précédents rendent.

| hook | lignes | ce qu'il tient | reçoit surtout |
|---|---|---|---|
| `useAppNavigation` | 160 | la page affichée et ce qu'elle montre (profil, chanson, playlist), l'adresse au démarrage et au retour / avance du navigateur (`popstate`), l'ouverture sur le profil (`OPEN_ON_PROFILE`), le Studio gardé en vie | l'utilisateur, `setMobileShowList`, `setLibraryInitialTab` |
| `useLibraryData` | 214 | les chansons, playlists et espaces de travail, les favoris, les imports (`ReferenceTrack`), l'espace ouvert dans Créer et les chansons de chaque espace, leur chargement | le jeton, `currentView` |
| `useAudioPlayer` | 346 | l'élément audio, la file, volume, vitesse, aléatoire, répétition, suivant / précédent, la barre d'espace | `songs`, la chanson sélectionnée |
| `useLibraryActions` | 313 | ce qui change la bibliothèque : recharger la liste, aimer, supprimer (chansons, imports), ouvrir / quitter / renommer un espace, une playlist supprimée ailleurs, une nouvelle pochette | les données, le lecteur (il arrête la chanson supprimée) |
| `useGenerationJobs` | 638 | de Créer à la chanson finie : carte provisoire, compteur, annulation du pré-vol, file d'attente des clics, requête, suivi de chaque tâche, pochette faite après l'audio, reprise après rechargement | `refreshSongsList`, les refs d'espace de travail |
| `useStudioLinks` | 162 | les liens de l'onglet Studio : l'audio envoyé à l'éditeur, les chansons d'un espace, « Ajouter un instrument », « Exporter vers la bibliothèque », les projets | `refreshSongsList`, `setCurrentView` |
| `usePlaylistModals` | 121 | les deux fenêtres pour ranger une chanson (nouvelle playlist / espace, ajouter à une playlist / un espace) et ce qu'elles font sur le serveur | `setPlaylists`, les rafraîchissements d'espace |

**Pourquoi la bibliothèque est en deux hooks :** le lecteur lit `songs`, et
supprimer la chanson en cours arrête le lecteur. Les données viennent donc
avant le lecteur, les actions après.

## Règles à garder

- **Une carte reprise après rechargement porte son `jobId`** : Annuler et Reset
  l'envoient, pas l'identifiant de la carte (`job_<id>`).
- **Les refs restent des refs.** `useGenerationJobs` reçoit
  `activeWorkspaceIdRef`, `refreshWorkspaceSongIdsRef` et
  `refreshActiveWorkspaceSongIdsRef` sous forme de refs : une tâche qui se
  termine longtemps après le clic lit l'espace ouvert à ce moment-là. Passer
  une valeur figerait l'état du moment du rendu.
- **Une page ne peut plus tout effacer** : la zone des pages et le Studio sont
  chacun dans un `PageErrorBoundary` (message et bouton « Recharger »).
- **Un sondage raté n'abandonne pas une génération** : une requête à la fois,
  30 échecs d'affilée avant l'abandon (`JOB_POLL_FAILURES_MAX`), de même pour
  l'instrument du Studio (`INSTRUMENT_POLL_FAILURES_MAX`, 45 min au plus).
- **La fin d'une chanson enchaîne par `playNextRef`** : l'écouteur `ended` est
  créé une seule fois ; il lit toujours le dernier `playNext` par la ref.
- **Un nouveau réglage restauré par Réutiliser** passe toujours par la charge
  utile *et* par le `params` du serveur (règle de `CreatePanel`). La requête est
  construite dans `components/generationRequest.ts` : un champ que le panneau
  pose doit y être listé, sinon `startGeneration` le perd sans rien dire
  (`generationRequest.test.ts` le vérifie sur une vraie charge utile du
  panneau ; `workspace-file.test.ts` y lit l'espace de travail envoyé).

## Ce qui reste dans App.tsx

- l'authentification, le thème, les largeurs des panneaux redimensionnables ;
- l'état d'interface : panneaux visibles, vue mobile, fenêtres (vidéo,
  pochette, nom, réglages, détails mobile, confirmation), notification ;
- de petits gestionnaires qui ne servent qu'à relier deux hooks : réutiliser,
  utiliser comme référence, reprendre (cover) une chanson ou un import, ouvrir
  la fenêtre vidéo ou pochette, mettre à jour une chanson partout où elle est
  affichée ;
- le rendu : `renderContent()` (le choix de la page) et la mise en page.

## Le filet de sécurité

`app.panel.test.tsx` rend l'`App` entier contre un faux serveur, en 20 cas :

| cas | ce qu'il vérifie | casse qui le fait échouer |
|---|---|---|
| N1 | l'adresse choisit la page ; `/` ouvre le profil | branche `/library` renommée |
| N2 | le retour du navigateur | écouteur `popstate` retiré |
| N3 | Entraînement et Outils ont une adresse, gardée au rechargement | routes `/training` et `/tools` retirées |
| P1 | lecture, barre d'espace | bascule de la barre d'espace retirée |
| P2 | la suivante à la fin, « répéter une » | `playNextRef.current = playNext` retiré |
| P3 | « précédent » avant / après 3 s | seuil passé à 300 s |
| G1 | envoi, suivi, chanson finie | rechargement de la liste après succès retiré |
| G2 | échec signalé, carte retirée | message d'échec retiré |
| G3 | annulation : serveur prévenu, suivi arrêté, place libérée | `clearInterval` de l'annulation retiré |
| G4 | l'espace de travail du clic part avec la requête ; l'espace ouvert à la fin est relu | carte rangée sans espace ; relecture retirée ; espace figé au clic |
| G6 | un clic en attente derrière une génération (brouillon du LM local) part quand on l'annule | `drainQueueWaiters()` retiré de l'annulation |
| G7 | quelques sondages sans réponse (serveur qui redémarre) gardent la carte ; la chanson arrive ensuite | abandon au premier échec |
| G8 | 30 sondages ratés d'affilée : abandon, avec un message | jamais d'abandon |
| G9 | une seule requête de suivi à la fois | garde « une à la fois » retirée |
| G10 | une chanson finie s'affiche même si la liste n'a pas pu être lue à cet instant | nouvel essai de relecture retiré |
| G5 | reprise après rechargement ; Annuler atteint la génération reprise | suivi des tâches reprises retiré ; carte reprise sans `jobId` |
| L1 | aimer, supprimer avec confirmation | appel « aimer » retiré |
| L2 | ajouter à une playlist | confirmation retirée |
| S1 | l'audio envoyé à l'éditeur ouvre `/studio` | passage à la page Studio retiré |
| E1 | une page qui ne se charge pas affiche un message ; le menu reste et une autre page s'ouvre | `PageErrorBoundary` retiré |

Chaque casse a été rejouée dans le hook où le code est arrivé : le cas
échoue toujours.

## Suites possibles

- **Découper le rendu** (`renderContent()` et les fenêtres) en composants : ils
  recevraient des dizaines de props transmises sans logique ; à faire seulement
  si le rendu grossit.
- ~~Sortir la construction de la requête de `handleGenerate`~~ : fait le
  4 décembre. `components/generationRequest.ts` (`enrichFromSample`,
  `buildGenerationRequest`) est testé à part, dont un cas qui vérifie que chaque
  champ posé par `CreatePanel` arrive dans la requête.
