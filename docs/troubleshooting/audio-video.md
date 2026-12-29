# Dépannage — Séparation de pistes et Video Studio

Fait partie du dépannage d'ACE-Step Studio : l'index de toutes les sections est
dans [`TROUBLESHOOTING.md`](../../TROUBLESHOOTING.md). Les numéros (§N) restent ceux
de l'ancien fichier unique, cités tels quels dans le code et le CHANGELOG.

---

<a id="s25"></a>

## 25. Video Studio — accumulation mémoire et mort par OOM

**Symptôme.** L'écran se fige complètement, curseur compris, pendant un rendu
vidéo. Reboot obligatoire. Aucune erreur applicative.

**Diagnostic.**

```bash
journalctl -k -b -1 | grep -i "out of memory\|oom-kill"
```

```
Out of memory: Killed process (python) anon-rss:13893236kB
cinnamon invoked oom-killer
```

13,9 Go de RSS sur une machine de 16 Go — le bureau lui-même manquait de
mémoire. Le `total-vm` à 77 Go est de la réservation virtuelle CUDA, sans
rapport.

**Cause.** `VideoGeneratorModal.tsx` accumulait **toutes** les images en base64
avant le premier envoi :

```ts
const frameData = canvas.toDataURL('image/jpeg', 0.85);
capturedFrames.push(frameData.split(',')[1]);   // libéré seulement à la fin
```

Une image 1080p JPEG q0.85 pèse ~250 ko, ~340 ko en base64, et JavaScript stocke
les chaînes en **UTF-16** : ~680 ko de RAM par image. Un rendu de 8 000 images
demande donc **~5,4 Go** pour le seul tableau, auxquels s'ajoutent le canvas,
l'`AudioBuffer` décodé et le `JSON.stringify` de chaque lot.

**Solution.** Ouvrir la session avant la boucle et téléverser chaque lot dès
qu'il est complet. Détail important : détacher le tableau **avant** l'`await`,
pour que le ramasse-miettes puisse travailler pendant la requête.

```ts
const flushFrames = async () => {
  const chunk = pendingFrames;
  pendingFrames = [];        // AVANT l'await
  await fetch('/api/render-video/frames', { ... });
};
```

Empreinte ramenée de ~5,4 Go à ~35 Mo. Mesuré : 8 042 images encodées sans
incident.

**Correctifs serveur associés** (`render-video.ts`) :

- `createReadStream(...).pipe(res)` au lieu de `readFile` + `res.send`, qui
  chargeaient le MP4 entier en RAM puis en faisaient une copie. Nettoyage du
  dossier déplacé sur l'événement `close` de la réponse.
- `frames[i] = ''` après écriture, pour libérer au fil de la boucle.
- Repli sur `libx264` si NVENC échoue : `hasNvenc()` ne vérifie que la présence
  de l'encodeur dans le binaire, pas que le GPU puisse l'allouer avec le modèle
  ACE-Step chargé.

**Réglage système.** Le swap était à 2 Go pour des pics à 14 Go. Porté à 16 Go,
avec `vm.swappiness=10` (défaut 60, trop empressé à swapper avec un
déchargement CPU permanent).

---

<a id="s26"></a>

## 26. Video Studio — fond vidéo noir (CSP)

**Symptôme.** Les fonds image fonctionnent, les fonds vidéo restent noirs — en
prévisualisation comme dans le MP4 exporté. Vaut pour les vidéos Pexels **et**
pour un MP4 importé localement. Signalé aussi en amont (issue #17, Windows/Chrome).

**Cause.** Le bloc `helmet` de `app/server/src/index.ts` définissait `imgSrc`
avec `blob:` — commenté en détail pour la prévisualisation des pochettes — mais
**pas de `mediaSrc`**. Sans cette directive, le navigateur retombe sur
`defaultSrc: ["'self'"]`, qui exclut `blob:`. Or un MP4 importé passe par
`URL.createObjectURL(file)`, donc une URL `blob:`.

```
Content-Security-Policy : media-src bloqué à l'adresse blob:http://localhost:3001/...
car elle enfreint la directive : « default-src 'self' »
```

**Solution.** Dans le bloc helmet, après `imgSrc` :

```ts
mediaSrc: ["'self'", 'data:', 'blob:', 'https:', 'http://localhost:*'],
```

Redémarrer le serveur (`tsx` ne recharge pas à chaud) puis **Ctrl+Maj+R** :
Firefox met les en-têtes CSP en cache. Vérification sans passer par l'UI :

```bash
curl -sI http://localhost:3001/ | grep -i content-security-policy
```

**Attention aux CSP multiples.** Le fichier en définit trois — helmet pour
l'application, plus deux `res.setHeader` pour `/editor` et `/demucs-web`. Quand
plusieurs politiques s'appliquent, le navigateur retient **l'intersection** : la
plus restrictive gagne toujours. Les deux dernières contenaient déjà `media-src`
avec `blob:`, ce qui donnait l'illusion que le besoin était couvert.

**Ce que ça ne règle pas.** Les vidéos Pexels butent sur CORS, pas sur la CSP.
Les images passent parce que `picsum.photos` renvoie les en-têtes ; le CDN vidéo
non. Retirer `crossOrigin='anonymous'` serait un faux correctif : la vidéo
s'afficherait mais le canvas deviendrait *tainted* et `toDataURL` lèverait une
`SecurityError` à la capture. Il faut un proxy serveur. **Non implémenté.**

**Défauts connexes corrigés** dans `VideoGeneratorModal.tsx` :

- Le repli sur image n'existait pas malgré le commentaire :
  `bgImageRef.current = null` dès que le type passait à « video ». Un échec
  vidéo ne laissait donc que le `fillRect` noir.
- `crossOrigin` n'est plus posé sur les URL `blob:` et `data:`, où il n'a
  aucun sens.
- Un bandeau ambre signale l'échec dans l'UI, au lieu d'un `console.warn`.

---

<a id="s27"></a>

## 27. Video Studio — le téléchargement audio et la fausse panne

**Symptôme.** Le rendu reste bloqué à 2 % indéfiniment. Aucune requête audio
visible dans l'onglet Réseau.

**Deux causes successives, à ne pas confondre.**

**a) URL vide.** `song.audioUrl` était `undefined` sur certains objets — le
champ existe aussi en `audio_url` selon la provenance. `fetch('')` vise la page
courante et **ne rejette jamais** : l'interface gelait sans le moindre message.
Le même fichier utilisait trois graphies différentes à trois endroits.

```ts
const resolveAudioUrl = (song: any): string =>
  (song?.audioUrl || song?.audio_url || song?.audio || '').trim();
```

**b) Délai inadapté.** Une fois l'URL résolue, un premier correctif imposait
60 s de plafond — et échouait sur des FLAC de 48 Mo parfaitement sains.

Pourquoi la bibliothèque ne souffre pas du même problème : le lecteur **diffuse
en flux** et démarre après quelques centaines de ko. L'export appelle
`decodeAudioData`, qui exige le fichier **complet**. Les deux chemins n'ont rien
à voir — d'où l'illusion trompeuse que « le morceau se lit bien, donc l'URL est
bonne ».

**Solution.** Un délai sur l'**absence de données** plutôt que sur la durée
totale : chaque morceau reçu repousse l'échéance. Un transfert lent mais vivant
n'est plus interrompu ; une vraie coupure est détectée en 120 s. Lecture par
morceaux avec `Content-Length` pour afficher une progression réelle.

**Note.** Aucune route ne sert de version compressée : `audioFormat` est un
choix fait à la génération. Les FLAC de 40-60 Mo doivent donc être téléchargés
entiers pour l'export vidéo.

**Progression figée — cause distincte.** `setTimeout(0)` programme une
macrotâche, entre lesquelles le navigateur *peut* peindre sans y être obligé si
la file est saturée. Avec ~50-100 ms de canvas par image, le rendu écran était
affamé. Remplacé par une cession sur `requestAnimationFrame`, toutes les 10
images au lieu de 30. `analyzeAudioOffline`, déclarée `async` sans le moindre
`await`, bloquait aussi le fil principal de bout en bout.

**Reste ouvert.** Une vidéo de fond courte est mise en boucle par
repositionnement de l'élément `<video>` à chaque image — 8 000 `currentTime`
avec une attente jusqu'à 50 ms chacune. Fonctionne, mais ralentit la capture.

---

<a id="s28"></a>

## 28. Séparation de pistes (Demucs Web) — dépendances distantes et gel mémoire

> **Page retirée en 3.6.0.** La séparation se fait côté serveur depuis longtemps (« Extraire les pistes »), et plus rien ne menait à `/demucs-web`.
> Si `app/server/public/models/` et `app/server/public/vendor/` existent encore, ils ne servaient qu'à elle et peuvent être supprimés.

**Contexte.** Video Studio possède déjà une séparation de pistes fonctionnant
entièrement dans le navigateur via ONNX Runtime Web (`app/server/public/demucs-web/`),
accessible depuis le menu d'un morceau (« Extraire les pistes (Stems) ») ou
directement sur `/demucs-web/?audioUrl=…`. Elle fonctionnait, mais dépendait de
trois ressources distantes à chaque session — donc inutilisable hors connexion,
et coûteuse en réseau à chaque ouverture de page.

---

### 28.1 — Le modèle était retéléchargé à chaque session (172 Mo)

**Symptôme.** Chaque ouverture de la page de séparation retélécharge
`htdemucs_embedded.onnx` (~172 Mo) depuis Hugging Face, alors qu'`app.js`
contenait déjà une constante `LOCAL_MODEL_URL` pointant vers un fichier local.

**Cause.** La logique de chargement essayait le distant **en premier**, le local
en repli — l'inverse de ce qu'on veut pour une application locale :

```js
// avant
try {
  await processor.loadModel(DEFAULT_MODEL_URL);   // distant, ~172 Mo
} catch {
  await processor.loadModel(LOCAL_MODEL_URL);     // local, jamais atteint
}
```

Et le fichier local référencé par `LOCAL_MODEL_URL = '../models/htdemucs_embedded.onnx'`
n'existait pas sur le disque.

**Solution.**

1. Télécharger le modèle une fois dans `app/server/public/models/htdemucs_embedded.onnx`
   (voir `fetch-assets.sh`, [§28](#s28).5).
2. Inverser l'ordre : local d'abord, distant en repli si le fichier local est absent.
3. **Servir `/models` avant le catch-all SPA.** Sans montage explicite,
   `express` renvoyait `index.html` avec un statut **200** pour toute URL
   inconnue — le fetch réussissait, mais `InferenceSession.create` échouait
   ensuite sur du HTML avec un message de bas niveau sans rapport
   (`protobuf parsing failed`), qui a fait perdre un temps considérable à
   chercher une corruption de fichier inexistante :

```ts
// index.ts — DOIT précéder le catch-all SPA
app.use('/models', express.static(path.join(__dirname, '../public/models')));
```

**Diagnostic pour la prochaine fois.** Avant de suspecter le fichier, vérifier
ce que le serveur sert réellement :

```bash
curl -sI http://localhost:3001/models/htdemucs_embedded.onnx | grep -i content-type
```

`application/octet-stream` = bon. `text/html` = le catch-all répond à la
place du fichier statique, quel que soit le code retourné par `curl` (souvent
200, ce qui trompe une vérification rapide qui ne regarde que le statut).

---

### 28.2 — Le runtime ONNX venait encore d'un CDN

**Symptôme.** Une fois le modèle local en place, la séparation échoue toujours
hors connexion.

**Cause.** `app.js` importe le runtime ONNX Runtime Web directement depuis
jsdelivr :

```js
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/ort.all.mjs';
```

Ce runtime charge lui-même dynamiquement ses fichiers `.wasm` (calcul réel)
depuis la même origine que le script importé.

**Solution.** Rapatrier le runtime en local (`npm pack onnxruntime-web@1.21.0`,
voir `fetch-assets.sh`), importer le fichier local, et surtout fixer le chemin
de résolution des `.wasm` en **absolu** :

```js
import * as ort from '/vendor/onnxruntime/ort.all.min.mjs';

// ABSOLU impératif : un chemin relatif est résolu depuis l'emplacement de
// ort.all.min.mjs lui-même (déjà /vendor/onnxruntime/), pas depuis la page —
// un chemin du type '../vendor/onnxruntime/' produit un /vendor/vendor/
// silencieusement erroné.
ort.env.wasm.wasmPaths = '/vendor/onnxruntime/';
```

Piège de vérification : un test de repli volontaire vers le CDN a révélé que
`wasmPaths` était bien appliqué — l'URL en échec devenait
`https://cdn.jsdelivr.net/vendor/onnxruntime/...`, confirmant le mécanisme —
ce qui a permis d'écarter une fausse piste (suspicion sur `ort.all.min.mjs`
lui-même) avant de trouver la vraie cause en 28.3.

Ne garder que les fichiers nécessaires à l'exécution WASM pure (pas de WebGPU
disponible sur toutes les machines) : `ort.all.min.mjs`,
`ort-wasm-simd-threaded.{wasm,mjs}`, `ort-wasm-simd-threaded.jsep.{wasm,mjs}`.
Les variantes WebGL/WebGPU/Node du paquet npm (~150 Mo à elles seules) sont
inutiles ici.

---

### 28.3 — Blocages intermittents malgré des fichiers locaux corrects

**Symptôme.** Modèle et runtime tous deux servis localement, avec les bons
types MIME, et pourtant le chargement échoue de façon **intermittente** :
dans l'onglet Réseau, des requêtes identiques vers
`ort-wasm-simd-threaded.jsep.mjs` alternent entre succès (304) et
`NS_ERROR_BLOCKED_BY_POLICY`, sans schéma apparent.

**Fausse piste explorée.** Le nombre de threads (12, un par cœur) a été
suspecté — le runtime crée onze workers qui rechargent le même module en
rafale, ce qui ressemble à une course. Réduire `ort.env.wasm.numThreads` à 4
n'a rien changé : ce n'était pas la cause.

**Cause réelle.** L'isolement cross-origin (nécessaire à `SharedArrayBuffer`
et donc au multithreading WASM) exige **deux** en-têtes simultanés sur
**chaque sous-ressource** de la page, pas seulement le document HTML :

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Le montage `/demucs-web` posait bien les deux sur les fichiers qu'il sert.
Mais `/models` et `/vendor` — ajoutés après coup, montés séparément — n'en
avaient **aucun**. Firefox active `crossOriginIsolated = true` de façon
optimiste au chargement de la page, puis rejette silencieusement, requête par
requête, toute sous-ressource dépourvue de `COEP` : d'où le mélange
succès/échec sur une URL identique, qui n'a rien à voir avec de la
concurrence.

**Diagnostic.** `crossOriginIsolated` dans la console renvoie `true` même
quand le problème est présent — ne pas s'y fier seul. Le tell est dans
l'onglet Réseau → en-têtes de réponse d'une requête vers `/models/…` ou
`/vendor/…` : `Cross-Origin-Embedder-Policy` y est absent alors qu'il est
présent sur les requêtes vers `/demucs-web/…`.

**Solution.** Poser les deux en-têtes sur `/models` et `/vendor` également :

```ts
app.use('/models', (req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  next();
}, express.static(path.join(__dirname, '../public/models')));

app.use('/vendor', (req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  next();
}, express.static(path.join(__dirname, '../public/vendor')));
```

**Règle générale.** Sur une page dépendant de l'isolement cross-origin, tout
nouveau montage statique qui lui sert des ressources doit reproduire les deux
en-têtes — ils ne s'héritent pas d'un préfixe de route à un autre.

---

### 28.4 — Gel de l'interface pendant l'extraction (contention mémoire)

**Symptôme.** Une fois 28.1-28.3 résolus, l'extraction aboutit mais Firefox
propose parfois d'arrêter la page pendant le traitement.

**Diagnostic.**

```bash
watch -n 2 free -h
```

Mesuré pendant une extraction avec ACE-Step chargé en parallèle : **13 Go
utilisés sur 15,9 Go, 515 Mo libres, 1,7 Go de swap sollicité**. `--no-lm`
(désactivation du seul LM local) ne change presque rien à ce chiffre — le
poids vient du DiT et du déchargement CPU permanent d'ACE-Step (voir [§25](#s25)),
pas du modèle de langage.

**Cause.** Deux moteurs d'inférence lourds coexistent sur une machine à
16 Go : ACE-Step (DiT + déchargement CPU) et l'inférence WASM de Demucs
(~180 Mo de protobuf décodé, poids et graphe alloués en mémoire de travail).
Sous cette pression, le système swappe, et un swap actif ralentit
suffisamment le rendu de la page pour déclencher l'avertissement "page ne
répond pas" de Firefox — ce n'est pas un blocage logique, la page continue de
progresser en arrière-plan.

**Contournement actuel (manuel).** Décharger le pipeline ACE-Step (bouton
existant dans l'onglet Modèles) avant de lancer une séparation. Sans ACE-Step
chargé, l'extraction dispose d'une marge confortable.

**Solution propre — non implémentée.** Le même motif que l'entraînement LoRA
([§3](entrainement.md#s3)) : deux tâches qui ne peuvent pas cohabiter sur une machine à VRAM/RAM
limitée. Généraliser le mécanisme de déchargement déjà utilisé par
l'entraînement pour qu'il se déclenche aussi avant une séparation de pistes,
plutôt que de dupliquer la logique une troisième fois pour la conversion MIDI
à venir.

---

### 28.5 — `fetch-assets.sh`

Script de rapatriement pour les deux ressources ci-dessus, à lancer une fois
après un clone du dépôt. Les dossiers cibles sont dans `.gitignore` — ~210 Mo
au total, hors dépôt :

```bash
./fetch-assets.sh
```

Idempotent : vérifie la taille des fichiers déjà présents avant de
retélécharger quoi que ce soit. La taille du modèle Demucs est vérifiée au
bit près (`Content-Length` confirmé) ; celle des fichiers du runtime ONNX
seulement approximativement, npm n'exposant que des tailles arrondies.

**À faire si le dépôt gagne un jour un mécanisme d'installation
automatisé** : appeler ce script depuis `run.sh` ou l'équivalent, pour que
l'étape ne soit plus manuelle.

---

### 28.6 — `pytorch_wavelets` sous Python 3.12 (DCW)

Note indépendante, sans lien avec la séparation de pistes, mais rencontrée le
même jour et concernant le même profil d'environnement.

**Symptôme.** `pytorch_wavelets` échoue à charger ses coefficients de filtre
(`coeffs.py`) sous Python 3.12, la faute à `pkg_resources`, retiré de
`setuptools` récent.

**Solution**, dans
`.venv/lib/python3.12/site-packages/pytorch_wavelets/dtcwt/coeffs.py` :

```python
# avant
from pkg_resources import resource_stream

# après — 2 lignes, rend le paquet independant de pkg_resources/setuptools
import importlib.resources as resources

def resource_stream(package, resource):
    return resources.files(package).joinpath(resource).open("rb")
```

**Portée.** Modification appliquée directement dans l'environnement virtuel :
ne survit pas à une reconstruction du `.venv`. À documenter dans le script
d'installation si le DCW ([§11](generation.md#s11)) doit rester utilisable sous Python 3.12 sans
intervention manuelle répétée.

---

### 28.7 — Piste explorée et abandonnée : déchargement automatique avant séparation

**Objectif initial.** Généraliser le contournement manuel de 28.4 (décharger
ACE-Step avant une séparation de pistes) en appel automatique depuis
`demucs-web`, sur le modèle de ce qui existe pour l'entraînement LoRA.

**Ce qu'on a découvert en creusant.** Il n'existe pas de mécanisme de
déchargement réutilisable côté moteur.

- `unload_models(*models)` (`acestep/training_v2/model_loader.py:376`) est
  générique et fonctionne bien, mais n'est appelée que dans le chemin
  d'entraînement (`estimate.py`, `preprocess.py`) — jamais depuis le serveur
  API de génération.
- La route `/v1/init` (`acestep/api/http/model_service_routes.py`) ne connaît
  qu'un seul mode : charger/remplacer un modèle. `InitModelRequest` n'a aucun
  champ permettant « décharge et ne recharge rien ».
- `initialize_service()`, qui fait le travail réel
  (`acestep/core/generation/handler/init_service_orchestrator.py:48`),
  déclare explicitement dans sa docstring qu'**elle ne décharge jamais
  l'ancien modèle avant de charger le nouveau** :

  > *"it does not short-circuit when components are already loaded"*

  Chaque changement de modèle (y compris depuis `ModelMenu.tsx`) charge donc
  le nouveau par-dessus l'ancien, en comptant sur le ramasse-miettes Python et
  un éventuel `torch.cuda.empty_cache()` en aval pour récupérer la mémoire —
  sans garantie de timing. Cause plausible, non confirmée, de pics mémoire
  observés ailleurs dans cette session.

**Pourquoi on s'est arrêté là.** Ajouter un vrai `/v1/unload` demanderait de
modifier `initialize_service` — ou d'écrire une fonction sœur qui connaît tous
les attributs qu'elle peuple (`self.dit`, `self.vae`, LM, tokenizer, cache…)
sans filet de tests pour vérifier qu'aucun n'est oublié. C'est une
modification du cœur du chargement de modèle d'ACE-Step, pas un ajout
d'endpoint isolé — hors de portée d'une session, et pas le genre de risque à
prendre sans tests dédiés.

**Contournement retenu.** Décharger manuellement via l'onglet Modèles avant
une séparation de pistes (voir 28.4). Zéro risque, un clic.

**Pour qui reprend ce chantier.** Le point d'entrée logique est
`InitServiceOrchestratorMixin.initialize_service` — regarder la suite de la
méthode (au-delà de la ligne 140) pour inventorier tous les attributs qu'elle
peuple, avant d'écrire une méthode `unload()` sœur qui les libère tous via
`unload_models(*[...])`. Traiter ça comme une modification du moteur ACE-Step
en amont, avec ses propres tests, pas comme un patch du portage Studio.

---

<a id="s59"></a>

## 59. Video Studio : « La vidéo de fond n'a pas pu être chargée » alors que la vidéo est chargée

**Constat (2026-10-17, Firefox).** Après l'import d'une vidéo de fond (« ✓ Video loaded », l'aperçu la lit), l'avertissement « La vidéo de fond n'a pas pu être chargée — une image est utilisée à la place » s'affichait quand même au-dessus du bouton de rendu.

**Cause.** Quand la vidéo de fond est remplacée (autre fichier, autre onglet de fond, retour sur « Video »), l'ancien élément vidéo est libéré en vidant sa source. Le navigateur déclenche alors, un instant plus tard, un événement d'erreur « source vide » sur cet ancien élément ; ses gestionnaires étaient encore actifs et levaient l'avertissement, alors que la nouvelle vidéo se chargeait normalement (reproduit dans Chromium avec une vraie vidéo : l'erreur arrive après le chargement du nouvel élément). Corrigé le 2026-10-18 : l'ancien élément est rendu muet avant d'être libéré (`app/services/backgroundVideo.ts`).

**Si l'avertissement reste affiché après la correction**, c'est un vrai échec : le navigateur ne sait pas lire cette vidéo. Causes fréquentes : codec non pris en charge (H.265/HEVC, certains enregistrements de téléphone ; Firefox sous Linux dépend des bibliothèques ffmpeg du système) ou source distante sans en-têtes CORS. Ré-encoder en H.264 (MP4) ou en WebM règle le premier cas : `ffmpeg -i entree.mov -c:v libx264 -pix_fmt yuv420p -c:a aac sortie.mp4`. Le rendu utilise alors une image à la place de la vidéo, comme le dit le message.
