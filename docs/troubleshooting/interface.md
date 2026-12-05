# Dépannage — Interface et développement

Fait partie du dépannage d'ACE-Step Studio : l'index de toutes les sections est
dans [`TROUBLESHOOTING.md`](../../TROUBLESHOOTING.md). Les numéros (§N) restent ceux
de l'ancien fichier unique, cités tels quels dans le code et le CHANGELOG.

---

<a id="s6"></a>

## 6. Objets `gr.update()` affichés bruts dans l'UI

**Symptôme.** Des champs contiennent littéralement `{"__type__":"update"}`, et
le compteur d'échantillons affiche 0 malgré un dataset chargé.

**Cause.** Gradio renvoie soit une valeur, soit un objet `gr.update()`
signifiant « ne change rien ». Les routes de `training.ts` recopient
`data[i]` tel quel ; côté React, `safeString()` finit par les sérialiser.

Le même objet en `data[1]` (dataframe) fausse le comptage :

```ts
sampleCount: Array.isArray((data[1] as any)?.data) ? (data[1] as any).data.length : 0
```

→ pas de `.data` sur un `gr.update()` → **0 échantillon**, d'où « Loaded 0
samples » puis « Éditer l'échantillon (1/0) ».

**Correctif.** Déballer côté serveur avant de renvoyer au front. Voir
`app/server/src/services/gradio-value.ts` (`gv()`, `dataframeRowCount()`).

**Mise à jour (04/10).** Ce correctif était décrit ici, mais `gradio-value.ts`
n'existait **pas** dans le dépôt : `training.ts` recopiait toujours `data[i]` tel
quel (66 lectures brutes, dont le code fautif cité ci-dessus). Il est désormais
réellement appliqué : 65 lectures enveloppées dans `gv()`, comptage par
`dataframeRowCount()`. `gv()` rend la valeur d'une sortie, la *nouvelle* valeur d'un
`gr.update(value=…)`, ou `undefined` pour un `gr.update()` sans valeur (que
`JSON.stringify` omet) ; `0`, `''` et `false` restent des valeurs. Même défaut dans
une autre route ? Utiliser ce helper, pas un nouveau contournement.

---

<a id="s8"></a>

## 8. Réflexes de développement

**Modification d'un fichier serveur** (`app/server/src/`) → **redémarrer
`run.sh`**. `tsx` charge les modules au démarrage et les garde en mémoire ;
une correction non redémarrée n'a aucun effet. Plusieurs heures ont été
perdues à déboguer du code qui n'était pas celui qui tournait.

**Modification d'un fichier front** (`app/components/`, `app/services/`) →
relancer `run.sh` : il recompile l'interface quand une source est plus récente que
`app/dist`, puis recharger le navigateur (Ctrl+Shift+R). Avant, `app/dist` n'était
compilé que s'il manquait : un `git pull` laissait l'ancienne interface en place, et
les nouveautés n'apparaissaient pas (le serveur, lui, prenait bien le nouveau code).
Sans relancer : `cd app && npx vite build`.

**Port déjà occupé.** Express bascule silencieusement sur 3002 si 3001 est
pris (`[Server] Port 3001 busy, trying 3002...`), ce qui peut faire coexister
deux instances — l'une avec l'ancien code. Vérifier :

```bash
ss -ltnp | grep -E "3001|3002|8001"
pkill -f "tsx.*app/server/src/index.ts"
pkill -f "acestep_v15_pipeline"
```

**Diagnostic d'un `spawn` silencieux.** Vérifier d'abord que le processus
existe vraiment, plutôt que de supposer :

```bash
ps aux | grep "train.py" | grep -v grep
nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv
```

**Attendre `[Pipeline] Ready!`** avant toute action dans l'UI. Un clic
prématuré donne `Connection errored out`, traduit en `500: Failed to start
training` — message trompeur qui n'a rien à voir avec la cause.

---

<a id="s14"></a>

## 14. Glisser-déposer — `dragstart` et `e.target` selon le navigateur

**Symptôme.** Un garde du type `e.target.closest('[data-no-drag]')` dans
`onDragStart` n'a aucun effet sous Firefox, alors que le code est correct.

**Cause.** Firefox émet `dragstart` sur l'élément **glissable** (celui qui porte
`draggable`), pas sur le nœud réellement sous le curseur. `e.target` est donc la
racine de la carte, au-dessus du conteneur marqué — `closest()` remonte et ne
trouve jamais le marqueur. Chrome, lui, cible le nœud profond.

**Solution.** Mémoriser la cible au `mousedown` (où `e.target` est correct) dans
une ref, et tester les deux dans `onDragStart` :

```tsx
const noDragRef = useRef(false);
// sur l'élément glissable :
onMouseDownCapture={(e) => {
  noDragRef.current = Boolean((e.target as HTMLElement).closest('[data-no-drag]'));
}}
// dans onDragStart :
if (noDragRef.current || (e.target as HTMLElement).closest('[data-no-drag]')) {
  e.preventDefault();
  return;
}
```

**Diagnostic.** Coller dans la console du navigateur :

```js
document.addEventListener('dragstart', e => { console.log('DRAGSTART', e.target, '| no-drag:', !!e.target.closest?.('[data-no-drag]'), '| types:', [...e.dataTransfer.types]); }, true);
```

Voir `app/components/SongList.tsx` (~l. 574-590).

---

<a id="s18"></a>

## 18. `t()` renvoie la clé — tous les replis i18n étaient morts

**Symptôme.** Des libellés bruts apparaissent dans l'interface : `generationSeed`,
`hintRetake`, au lieu du texte prévu.

**Cause.** `I18nContext.tsx` implémente la cascade
`translations[language][key] || translations.en[key] || key`. Le motif employé
partout dans `CreatePanel.tsx` :

```ts
t('maClé') || 'repli'
```

reçoit donc toujours une chaîne non vide à gauche, et **n'applique jamais le
repli**. Le bug était latent sur les 98 sites du fichier, invisible tant que les
clés existaient.

**Solution.** Helper local, et conversion mécanique des 98 sites :

```ts
const tf = useCallback((key: string, fallback: string): string => {
  const value = t(key);
  return !value || value === key ? fallback : value;
}, [t]);
```

**À faire.** Ajouter les clés dans `I18nContext.tsx` — les replis sont en français
en dur, donc l'anglais affiche du français sur ces libellés : `audio`, `remix`,
`modification`, `soon`, `coverNoiseStrength`, `hintCoverNoiseStrength`,
`hintInstructionEmpty`, `generationSeed`, `rerollSeed`, `warnSeedMinusOne`,
`warnSeedBulk`, `hintRetake`, `warnRetakeVariance`, `warnRetakeSeedRandom`.

---

<a id="s29"></a>

## 29. Playlists vs Espaces de travail — séparation, et bugs qui en ont découlé

**Contexte.** Une fonctionnalité « Espaces de travail » a été construite par
petites étapes sur plusieurs sessions : d'abord réutilisant entièrement les
données de Playlist (deux onglets, mêmes données — délibéré à l'époque, pour
avancer vite), puis séparée réellement une fois le partage jugé gênant en
pratique (« créer un espace se répercute sur playlist et vice versa »).

### 29.1 — Séparation par colonne `kind`, pas par table séparée

Décision retenue après discussion : ajouter une colonne `kind` (`'playlist'`
par défaut, ou `'workspace'`) sur la table `playlists` existante, plutôt que
créer une table dédiée. Réutilise toute l'infrastructure déjà en place
(création, ajout de chanson, suppression), pas de duplication.

**Piège découvert en préparant la migration** : ce projet utilise
**SQLite** via `better-sqlite3` (confirmé dans `db/pool.ts`), pas
PostgreSQL — malgré une syntaxe de requêtes (`$1, $2`, `RETURNING *`) qui y
ressemble fortement. Une première migration écrite en SQL PostgreSQL
(`ALTER TABLE ... ADD CONSTRAINT`) aurait échoué : SQLite ne supporte pas
l'ajout de contrainte `CHECK` après coup sans reconstruire toute la table.
Solution : script Node.js (`run-migration-kind.mjs`) utilisant directement
`better-sqlite3`, la même bibliothèque que le serveur — élimine tout risque
d'incompatibilité de version entre un `sqlite3` système et le binaire
embarqué. Sauvegarde automatique du fichier avant modification, vérification
d'idempotence (colonne déjà présente = ne rien refaire).

**Piège Express** : toute nouvelle route de préfixe fixe (`GET
/workspace-song-ids`) doit être déclarée **avant** `GET /:id` dans le
routeur, sinon Express interprète le préfixe comme une valeur de `:id` et la
route n'est jamais atteinte.

### 29.2 — « Mon espace de travail » : virtuel, pas une ligne en base

Deux options envisagées pour le fil d'Ariane par défaut : une vraie ligne
créée à l'installation (avec migration pour les comptes existants, logique
d'attribution automatique à chaque génération, protection contre le
renommage/suppression), ou une vue calculée par exclusion. La seconde a été
retenue — plus simple, aucune migration supplémentaire, et explique
naturellement pourquoi cette vue n'est ni renommable ni supprimable :
elle n'existe pas en tant qu'entité.

**Implémentation** : `GET /api/playlists/workspace-song-ids` renvoie l'union
des identifiants de chansons appartenant à *n'importe quel* espace nommé
d'un utilisateur (une seule requête SQL, pas N appels). Côté client, la vue
par défaut affiche toutes les chansons **sauf** celles présentes dans cette
union. Rafraîchi à quatre moments : chargement initial, ajout d'une chanson
à un espace, retrait d'une chanson, suppression d'un espace entier — chacun
de ces cas change potentiellement l'ensemble d'exclusion, et un oubli aurait
laissé une chanson invisible ou visible à tort jusqu'au prochain
rechargement complet (motif déjà rencontré plusieurs fois, voir [§29](#s29).3).

### 29.3 — État périmé après suppression de playlist

**Symptôme.** Suppression d'une playlist réussie côté serveur, mais sa
carte reste visible et cliquable dans la grille. Cliquer dessus tente de
rouvrir un identifiant qui n'existe plus → 404 (« Playlist not found »).
Seul un rechargement complet (Ctrl+Maj+R) purge l'entrée fantôme.

**Cause.** `PlaylistDetail.tsx` appelait bien l'API de suppression, mais ne
prévenait jamais le composant parent (`App.tsx`) — son état local
`playlists` n'était donc jamais mis à jour.

**Correctif.** Callback `onPlaylistDeleted`, appelé après succès de
l'appel API, qui retire la ligne de l'état local. Même motif appliqué à
`onSongRemovedFromPlaylist` (retrait d'une chanson) pour la même raison —
sans lui, une chanson retirée d'un espace resterait exclue à tort de « Mon
espace de travail » (voir [§29](#s29).2) jusqu'à rechargement.

**Leçon générale** : toute action qui modifie une relation chanson↔espace
côté serveur doit avoir un chemin de retour explicite vers l'état du
composant parent qui affiche des vues dérivées de cette relation. Un
`console.error` silencieux en cas d'échec ne suffit pas non plus — voir
[§29](#s29).4 pour un cas où l'absence totale de callback avait rendu une action
entièrement muette, sans la moindre erreur.

### 29.4 — Actions du menu déroulant silencieuses depuis la Bibliothèque

**Symptôme.** « Reprendre la chanson (Cover) » et « Utiliser comme
référence » ne faisaient rien du tout, sans erreur console, quand
déclenchées depuis l'onglet Bibliothèque — alors qu'elles fonctionnaient
(avec un bug différent, voir [§29](#s29).5) depuis l'onglet Créer.

**Cause.** `LibraryView.tsx` affiche `SongDropdownMenu` directement, sans
passer par `SongList`/`SongItem`. Trois callbacks (`onCoverSong`,
`onUseAsReference`, `onAddToWorkspace`) n'étaient tout simplement jamais
déclarés dans son interface de props ni transmis à ses deux instances
internes de `SongDropdownMenu` — ni erreur de compilation (props
optionnelles) ni erreur d'exécution (`handleAction(undefined)` se contente
de fermer le menu), juste un silence total.

**Correctif.** Les trois callbacks ajoutés à l'interface, à la
déstructuration, et transmis aux deux blocs `<SongDropdownMenu>`.

**Leçon générale** : quand un même menu contextuel (`SongDropdownMenu`)
est intégré à plusieurs endroits du code (`SongList`/`SongItem` d'un côté,
`LibraryView` de l'autre, sans partager de composant commun), toute
nouvelle action ajoutée doit être vérifiée aux **deux** points d'intégration
— sinon elle ne fonctionne que là où elle a été testée en premier.

### 29.5 — Cover/Reference : audio chargé, mais section pas affichée

**Symptôme.** Cliquer sur « Reprendre la chanson (Cover) » depuis
l'intérieur de l'onglet Créer (par exemple en filtrant sur un espace de
travail) chargeait bien l'audio, mais la section « Cover » ne s'affichait
jamais — l'interface restait sur le mode déjà actif.

**Cause.** `applyAudioTargetUrl` (CreatePanel.tsx) dérivait `taskType` du
mode **déjà actif** au moment du clic, pas de l'intention réelle de
l'action :
```ts
const mode = AUDIO_MODE_MAP[audioMode];  // mode COURANT, pas celui visé
setTaskType(mode.field === target ? mode.taskType : 'text2music');
```
Si tu étais sur Inspiration en cliquant Cover, `taskType` retombait sur
`text2music` : l'audio se chargeait dans le bon emplacement mais rien ne
disait à l'interface de changer de section pour le montrer. Sans erreur,
sans plantage — juste un état incohérent.

**Correctif.** `pendingAudioSelection` transporte désormais un `mode`
explicite (`AudioModeId`), fixé par l'appelant (`handleCoverSong` →
`'cover'`, `handleUseAsReference` → `'inspiration'`). `applyAudioTargetUrl`
bascule `audioMode` **avant** de calculer `taskType`, en lisant le
paramètre reçu plutôt que l'état React (asynchrone — le relire juste après
`setAudioMode()` aurait donné l'ancienne valeur, piège classique de
fermeture obsolète).

### 29.6 — Recherche qui plante : `.tags.some is not a function`

**Symptôme.** Taper le premier caractère dans la recherche, à l'intérieur
d'un espace de travail filtré, faisait planter tout le rendu de l'onglet
Créer (écran noir).

**Cause.** `song.tags.some(...)`, appelé sans protection dans le filtre de
recherche. Toutes les voies de construction d'objet chanson vérifiées
(`refreshSongsList` dans App.tsx, le mapping de `PlaylistDetail.tsx`)
fixent correctement `tags: s.tags || []` — la source exacte du morceau
fautif n'a **pas** été identifiée avec certitude cette session.

**Correctif.** Garde-fou défensif (`Array.isArray(song.tags) ? song.tags :
[]`), étendu par précaution à `title`/`style` (même risque de `.toLowerCase()`
sur `undefined`). Rend le plantage impossible sans avoir besoin de connaître
la cause exacte — mais celle-ci reste à élucider si elle se reproduit.

**Piège de plantage identique déjà rencontré** : voir la découverte de
`createdAt` en `snake_case` au lieu de `camelCase` dans `PlaylistDetail.tsx`
([§29](#s29).3-adjacent, session du 24/08) — même famille de bug (objet chanson
divergent de la forme canonique), cause différente cette fois.
Décoder la boucle une seule fois vers un tableau d'images serait la bonne
approche.

---

<a id="s38"></a>

## 38. Contrôle des types de l'interface

`cd app && npm run typecheck` (= `tsc --noEmit`) : **0 erreur** attendue. TypeScript est en mode strict et refuse le code inutilisé
(`strict`, `noUnusedLocals`, `noUnusedParameters`, dans `app/tsconfig.json` et `app/server/tsconfig.json`).

`cd app && npm run lint` : les règles des hooks React (ESLint, `eslint.config.mjs`), **0 erreur** attendue. Un effet ou un
callback qui ne déclare pas tout ce qu'il lit est une erreur. Un effet qui ne réagit volontairement qu'à une partie dit pourquoi,
sur la ligne `eslint-disable-next-line` placée au-dessus de sa liste. La CI fait les deux contrôles avant les tests.

**Pourquoi ce contrôle ne disait presque rien avant.** `@types/react` et `@types/react-dom` n'étaient ni déclarés ni installés.
TypeScript traitait donc tout React (hooks, composants) comme non typé, et le mode strict étant désactivé il ne s'en plaignait
pas : les 8 erreurs visibles n'étaient que ce qui affleurait. Avec les types, il y en avait 74 dans 14 fichiers. Elles cachaient
de vrais défauts, corrigés par étapes :

- une chanson d'une playlist affichait sa durée en secondes (« 187 ») au lieu de « 3:07 » dans le panneau de droite ;
- 21 clés de traduction manquaient à l'anglais, donc aux autres langues : l'interface affichait l'identifiant brut
  (« allSongs », « uploads », « downloadingModel Nom du modèle... », y compris en français) ;
- des types en retard sur ce que font vraiment le serveur et le moteur (`repaintMode: 'most_natural'`, les optimisations de VRAM de la
  barre latérale, le `mode` de la sélection audio) ;
- du code mort hérité du projet d'origine : les badges, le niveau de compte et « Soutient depuis… » de `UserProfile.tsx`, dont le
  serveur n'envoie jamais les champs.

**Si `npm run typecheck` signale beaucoup d'erreurs sur `react`** : les types ne sont pas installés. `cd app && npm install`.

**S'il signale des modules introuvables dans `server/src`** (`@gradio/client`, `node-id3`...) : le `tsconfig.json` de `app/` n'a pas
d'`include`, donc `tsc` vérifie aussi les 49 fichiers de `app/server/src`, qui ont leurs propres dépendances. `cd app/server && npm install`
(l'installation normale s'en charge déjà).

**Ce que le typage ne verra jamais.** Les écrans d'entraînement LoRA (`LoraPanel`, `DatasetTab`, `ExportTab`, `ModelConfigSection`,
`TrainTab`) reçoivent `t` en paramètre, typé `(key: string) => string` : TypeScript ne peut vérifier aucune de leurs clés. Le test
`app/i18n/usedKeys.test.ts` lit le code source à sa place et échoue si un composant demande une clé absente de l'anglais. Sa liste de dette
connue, `KNOWN_GAP`, est vide depuis que les 40 clés des écrans d'entraînement ont été traduites : toute nouvelle clé manquante fait
échouer le test. `app/i18n/missingKeys.test.ts` vérifie que les clés ajoutées par ce chantier existent dans les six langues.

**Limites connues.** Le mode strict reste désactivé (`strictNullChecks` en particulier) : activer le mode strict ferait apparaître une
classe d'erreurs entièrement différente, à traiter à part. Les textes japonais, coréen, russe et chinois ajoutés par ce chantier ne
sont pas relus par un locuteur natif.

---

<a id="s39"></a>

## 39. Textes affichés sans traduction : les trois garde-fous

Un texte écrit directement dans un composant, ou une clé absente d'une langue, s'affiche tel quel dans **toutes** les langues : « Rien à
envoyer au moteur… », « Service prêt », « Séparation en cours… » étaient vus par des anglophones. TypeScript ne le voit pas (`tf` accepte
n'importe quelle chaîne, c'est voulu ; un texte en dur n'est qu'une chaîne). Trois tests lisent donc le code à sa place :

- `app/i18n/usedKeys.test.ts` : un `t('clé')` dont la clé n'existe pas dans `en.ts`, y compris dans les écrans d'entraînement LoRA, qui
  reçoivent `t` en paramètre. `KNOWN_GAP`, la liste de dette connue, est vide : n'y ajouter une clé que le temps de la traduire.
- `app/i18n/fallbackKeys.test.ts` : un `tf('clé', 'secours')` dont la clé manque (le secours, souvent en français, s'affichait à tous).
- `app/i18n/hardcodedFrench.test.ts` : du **texte français écrit en dur** (entre balises, `title`, `placeholder`, message d'erreur, libellé
  d'une table de configuration…). Il lit le code comme le compilateur, ignore les commentaires, les comparaisons et le secours d'un
  `t('clé') || 'texte'`, et se vérifie lui-même (cinq cas de contrôle) pour ne pas se taire par erreur.

**Ajouter un texte.** Une clé en `camelCase` dans les **six** fichiers `app/i18n/*.ts`, puis `t('clé')` dans le composant. Pour un texte qui
contient une valeur (une adresse, un code HTTP, une durée), un marqueur `{{nom}}` plutôt qu'une phrase avec la valeur collée :
`fillTemplate(t('clé'), { nom: valeur })` (`app/utils/fillTemplate.ts`). Chaque langue place la valeur où sa grammaire l'exige, et
`formerlyHardcodedKeys.test.ts` vérifie que les six traductions gardent les mêmes marqueurs. Réutiliser une clé existante (`download`,
`pause`, `starting`, `modelLoading`) plutôt que d'en créer une seconde pour le même mot.

**Les noms des modes audio** (`AUDIO_MODES` dans `CreatePanel.tsx`) sont des clés typées `TranslationKey` : une clé inexistante ne compile
pas. « Cover », « Inspiration », « Mashup » et « Sample » restent identiques dans toutes les langues (ce sont des termes).

**Messages du serveur.** Ce que le serveur renvoie ou lance est en **anglais**, comme le reste de son code : il ne connaît pas la langue de
l'interface, donc il ne peut pas la traduire, et l'interface affiche son texte tel quel quand elle le reçoit (`setError(data.error || t('…'))`
ne traduit que le repli). `app/server/src/messageLanguage.test.ts` échoue si un message français y apparaît, dans le TypeScript comme dans
le champ `error` des scripts Python. Les **journaux** (`console.*`, erreur standard des scripts) sont pour le développeur et peuvent rester
dans n'importe quelle langue : quelques-uns sont encore en français, volontairement.

**Ce qui reste, mesuré sur le commit 714c4c7 (analyse de l'arbre syntaxique, avec les limites ci-dessous) :**

- environ 336 textes **anglais** écrits en dur (générateur de vidéo, panneaux des fournisseurs, `CoverRegenModal`…) : une lacune de
  traduction pour les autres langues, pas un affichage dans la mauvaise langue ;

**Limites.** Un texte rangé dans une variable ou une fonction puis affiché plus loin échappe à la lecture du code ; et le test du français en
dur reconnaît les mots par leurs accents et par une courte liste de mots : un mot français simple, sans accent et absent de la liste, passe.
Les textes japonais, coréen, russe et chinois ne sont pas relus par un locuteur natif.

---

<a id="s58"></a>

## 58. Pochettes IA locales : l'interrupteur est grisé, ou la pochette reste le dégradé

**Contexte (2026-10-16).** Les pochettes ne viennent plus de Pollinations.ai : l'interrupteur « Pochette générée par IA (locale) » de l'onglet Créer fait dessiner la pochette par le serveur, avec SDXL Turbo (`app/server/scripts/cover_worker.py`, `diffusers`), une fois l'audio terminé. Sans cet interrupteur, ou sans GPU, un morceau garde son dégradé par défaut (celui de l'interface, aussi intégré au MP3).

**Interrupteur grisé, texte « Indisponible en mode processeur ».** Normal sur un PC sans GPU : `HW_MODE=cpu` (voir `hardware_profile.env`). Seul le dégradé et l'import d'une image sont possibles.

**Interrupteur grisé, texte « le modèle d'image local n'a pas pu démarrer ».** Le processus Python a échoué avant d'être prêt ; la console du serveur affiche la cause, ligne préfixée `[cover-ai]` ou `[cover-worker]`. Les causes prévues : pas de GPU CUDA visible par PyTorch ; `diffusers` ou une de ses dépendances absente de `.venv` ; téléchargement du modèle interrompu (`stabilityai/sdxl-turbo`, variante fp16, environ 7 Go, dans `models/`). Après un échec de démarrage, le serveur ne réessaie pas pendant 5 minutes ; il suffit ensuite de rouvrir l'onglet Créer. `COVER_AI=off` désactive la fonction, `COVER_MODEL=<dépôt Hugging Face>` change de modèle.

**`cannot import name 'get_cached_repo_tree' from 'huggingface_hub'` (corrigé le 2026-10-16).** Constaté au premier essai sur la RTX 5060 : le processus des pochettes échouait avant de charger le modèle. `diffusers` 0.40, que l'installateur fixe pour ACE-Step, importe deux noms qui n'existent que dans `huggingface_hub` 1.x (`get_cached_repo_tree` et `errors.CachedRepoTreeNotFoundError`), alors que l'installateur garde `huggingface_hub` sous la 1.0 pour `transformers`. Le moteur audio n'est pas touché (il n'importe de `diffusers` que le décodeur audio), mais aucun pipeline d'image ne s'importait. Le processus (`cover_worker.py`) fournit désormais ces deux noms avant d'importer `diffusers` (`diffusers` n'appelle `get_cached_repo_tree` que hors ligne, pour relire un cache ; la version de remplacement dit « rien en cache » et il prend alors son chemin normal), et utilise `StableDiffusionXLPipeline` directement plutôt que `AutoPipelineForText2Image`, qui importe tous les pipelines de `diffusers`. Les versions installées n'ont pas été modifiées.

**Beaucoup de pianos (ou toujours le même instrument) sur les pochettes** (corrigé le 2026-10-18). La description du morceau écrite par le moteur (« solo piano… ») dit à quoi ressemble le **son**, pas l'image ; elle servait pourtant de base au prompt. Pour un morceau avec paroles, le prompt reprend désormais le refrain (à défaut le premier couplet), sans balises ni onomatopées ; les noms d'instruments sont retirés de la description. Limite : le modèle d'image comprend surtout l'anglais, des paroles en français ou dans une autre langue donnent des images plus vagues. Quand le modèle de langage (OpenRouter) écrit le morceau, il fournit sa propre description visuelle en anglais, tirée des paroles : c'est elle qui est utilisée. Vous pouvez aussi écrire quelques mots d'image dans la description du morceau (« lanternes sur une mer d'argent ») : ils passent en premier.

**Visages déformés sur les pochettes (surtout les visages « réalistes »).** Limite du modèle : SDXL Turbo, distillé pour aller vite, à 512 px et en quelques étapes, dessine mal les visages. Deux causes venaient en plus du prompt (corrigées le 2026-10-17) : la mention « no people » (ajoutée aux instrumentaux) apportait le mot « people » à l'image, et les « female vocals » / « male lead vocal » de la description du morceau faisaient dessiner un chanteur. Les mots de voix sont retirés, chaque prompt demande « landscape, still life, abstract shapes », et le modèle de langage reçoit la consigne de décrire lieux, objets, nature ou formes abstraites, jamais un portrait. Si vous voulez quand même une personne, dites-le dans votre propre description (« portrait of… ») : le décor imposé est alors omis, mais le visage restera approximatif ; « Régénérer la pochette » permet d'essayer d'autres graines. Un modèle plus gros (`COVER_MODEL`, par exemple un SDXL complet) donne de meilleurs visages, au prix de plus de VRAM et de temps, et sans la garantie du chemin Turbo (`guidance_scale=0`, 4 étapes) : non vérifié.

**La première pochette met très longtemps.** Elle comprend le téléchargement (environ 7 Go) puis le chargement du modèle ; les suivantes prennent quelques secondes tant que le processus reste chargé (il est arrêté après 3 minutes d'inactivité pour rendre la mémoire vidéo).

**La pochette n'apparaît qu'après un rechargement de la page (F5)** (corrigé le 2026-10-17). Le serveur dessine la pochette après la fin de l'audio ; l'interface arrêtait de suivre le morceau à ce moment-là. Elle interroge maintenant la tâche toutes les 4 secondes tant que le serveur indique `coverPending`, puis recharge la liste (45 minutes au plus). Si vous quittez ou rechargez la page pendant l'attente, la pochette est quand même enregistrée par le serveur et s'affiche au chargement suivant.

**La pochette arrive longtemps après la fin de l'audio.** Le serveur attend qu'aucune génération audio ne soit en file ou en cours (jusqu'à 30 minutes) : le modèle d'image et le moteur audio se partagent la carte, et une pochette ne doit jamais faire échouer un morceau par manque de mémoire. Si l'attente est dépassée, le morceau garde son dégradé ; « Régénérer la pochette » permet de la refaire à la demande.

**« L'image n'a pas pu être générée ».** Une image seule a échoué (par exemple une image noire, signalée par le processus plutôt qu'enregistrée) ; réessayer donne une autre graine.

**Non vérifié.** Le chemin SDXL Turbo complet (téléchargement, chargement avec `enable_model_cpu_offload`, génération sur une carte de 8 Go à côté du moteur audio) n'a pas pu être exécuté dans l'environnement de développement, qui n'a pas de GPU : les tests couvrent le protocole entre le serveur et le processus avec un faux processus, les routes, le dégradé et l'interface.
