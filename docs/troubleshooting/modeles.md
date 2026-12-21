# Dépannage — Modèles et catalogue de LoRA

Fait partie du dépannage d'ACE-Step Studio : l'index de toutes les sections est
dans [`TROUBLESHOOTING.md`](../../TROUBLESHOOTING.md). Les numéros (§N) restent ceux
de l'ancien fichier unique, cités tels quels dans le code et le CHANGELOG.

---

<a id="s40"></a>

## 40. Installer un LoRA depuis Hugging Face (serveur)

Trois routes, avec la même authentification que `/api/lora` : `POST /api/lora-hub/inspect` (qu'y a-t-il dans ce dépôt ?),
`POST /api/lora-hub/install` (lance l'installation et répond tout de suite avec une tâche) et `GET /api/lora-hub/installs/:id` (progression).
Un LoRA installé est rangé dans `ACE-Step-1.5/lora_output/<nom>/`, là où `GET /api/lora/available` le liste déjà : il apparaît tout seul dans le
menu LoRA. Le catalogue et l'interface viennent ensuite ; ce qui existe ici, c'est le moteur d'installation.

**Pourquoi pas un simple téléchargement.** Les LoRA ACE-Step publiés sont hétérogènes : le fichier de poids porte des noms différents
(`adapter_model.safetensors`, `deep_house-v1.safetensors`, `vocal_instrument_merge_adapter_model.safetensors`…) et plusieurs notices disent de le
renommer à la main ; un dépôt peut en contenir plusieurs ; chaque LoRA est lié à un modèle de base (Turbo 2B, base 2B, XL), et un mauvais
appariement donne du bruit ou ne tient pas en 8 Go ; la licence et le mot déclencheur sont dans du texte libre.

**Règles, quelle que soit la source** (un lien collé, plus tard une entrée du catalogue) :

- seuls les fichiers que **l'API du Hub liste elle-même** sont téléchargés : un nom saisi par l'utilisateur est vérifié contre cette liste, jamais
  utilisé comme chemin ;
- seuls `.safetensors` (un format qui ne peut pas exécuter de code) et `adapter_config.json` sont installés ; `.bin`, `.pt`, `.ckpt` sont refusés ;
- les fichiers sont lus **au commit** que l'API a annoncé, pour que ce qui est listé soit ce qui est reçu ;
- l'installation est **atomique** : dossier temporaire caché `.hub-tmp-*`, taille et `sha256` vérifiés, puis un seul renommage ; rien de
  demi-installé n'apparaît dans le menu ;
- jamais de choix silencieux : plusieurs `.safetensors` sans nom standard → la réponse est `choose_file` avec la liste ;
- `cardData` (licence, modèle de base, tags) est du texte libre de l'auteur : seules de courtes chaînes simples en sont gardées ;
- le dossier de destination est assaini (`../`, `checkpoints`, `runs` sont refusés) et **ne contient jamais de point** : `acestep1.5` devient `acestep1_5`, car le moteur
  prend le nom du dossier pour le nom de l'adaptateur et PEFT refuse un « . » dedans (voir le [§41](#s41), « Charger un LoRA ») ; un LoRA existant n'est jamais écrasé.

**Variables d'environnement** (les mêmes que `huggingface_hub`) : `HF_ENDPOINT` (défaut `https://huggingface.co`) et `HF_TOKEN` ou
`HUGGING_FACE_HUB_TOKEN` pour un dépôt privé ou à accès restreint. Le jeton n'est envoyé qu'au Hub lui-même, jamais au CDN vers lequel il redirige.

**Ce que l'installation écrit** : `adapter_model.safetensors`, `adapter_config.json` et `lora_hub.json` (dépôt, commit, fichier d'origine, `sha256`,
taille, licence, modèle de base, rang, mot déclencheur et réglages recommandés quand l'auteur les publie, date). Les codes d'erreur : `invalid_source`, `not_found`, `forbidden`, `rate_limited`, `unsupported_format`,
`no_weights`, `no_adapter_config`, `unsupported_adapter`, `invalid_adapter_config`, `choose_file` et `unknown_file`, `already_installed`,
`already_installing`, `busy` (deux installations à la fois au plus), `too_large` (4 Go), et, dans la tâche, `checksum_mismatch`, `size_mismatch`,
`download_stalled` (60 s sans données).

**Le catalogue et la compatibilité** (étape 2b). `app/server/catalog/lora-catalog.json` (`"schema": 1`) liste les LoRA proposés ; c'est un pointeur,
jamais une copie : les poids viennent toujours du dépôt de l'auteur, sur le disque de l'utilisateur. Le fichier est lu à chaque requête (le modifier ne
demande pas de redémarrage) et **comme un fichier non fiable** : une entrée invalide est ignorée et signalée dans `problems`, jamais « réparée », et ne fait
pas tomber les autres. Une entrée peut **épingler** le commit (`revision`, 7 à 40 chiffres hexadécimaux : une branche bouge) et le `sha256` des poids : si
le dépôt n'a plus ces poids-là, l'installation refuse (`catalog_checksum_mismatch`), avant le téléchargement quand le Hub publie un checksum, après sinon.
Le catalogue livré n'épingle que ce qui a été installé et vérifié, avec `verified` daté.
Un commit précis est demandé au Hub à `/api/models/<dépôt>/revision/<commit>`, la forme de ses propres clients (`huggingface_hub`, `@huggingface/hub`), et **non** par
un paramètre `?revision=` sur l'adresse de base, que l'API ne lit pas et qui répondrait pour le sommet du dépôt : l'épingle serait alors inutile exactement quand
l'auteur a mis son dépôt à jour. Une révision inconnue est refusée (`not_found`), jamais remplacée par la version actuelle. Le faux Hub des tests se comporte de
même (historique par commit, `?revision=` ignoré, 404 pour une révision inconnue), et un test échoue si la mauvaise forme revient.

Routes : `GET /api/lora-hub/catalog?activeModel=&vramGb=` (chaque entrée avec `installed` et `compatibility`), `POST /api/lora-hub/catalog/:id/install`
(le dépôt, le fichier, le commit et le checksum viennent de l'entrée, **jamais du corps de la requête**), `GET /api/lora-hub/installed`. `POST /inspect` renvoie
en plus `compatibility` et `catalogEntry` : **une entrée prête à coller dans le catalogue**, épinglée sur ce qui vient d'être vu (`verified: null` jusqu'à ce que
le LoRA ait été installé et écouté).

**Compatibilité** (`services/lora-compat.ts`, fonction pure). `incompatible` seulement pour une taille différente : un LoRA 2B ne se charge pas sur un XL, les
couches n'ont pas les mêmes dimensions. Un LoRA entraîné sur Turbo et utilisé sur Base se charge mais donne un autre résultat : `warning`. `compatible` n'est dit
que si la taille ET la famille sont connues des deux côtés et égales ; sinon `unknown`, jamais une supposition. Les sources (fichier de métadonnées, dépôt,
`adapter_config.json`, étiquettes) sont recoupées, et une contradiction est signalée (`conflicting_info`).

**Le modèle chargé vient du client, jamais d'une valeur par défaut du serveur.** Le client le lit dans `GET /api/generate/model-status` (une fois que le moteur
a répondu) et la VRAM dans `/system-info` (`vram_total`, en Go), et les passe en `activeModel` et `vramGb`. Le serveur ne s'en sert pas comme repli : dans
`generate.ts`, `getActiveLoadedModel()` vaut `DEFAULT_MODEL` (`acestep-v15-xl-turbo-bf16`) dès le démarrage, et ne devient le vrai modèle qu'après un sondage
réussi ; avant cela c'est une valeur par défaut, pas un modèle chargé, et un verdict construit dessus serait assuré et faux. Sans `activeModel`, le verdict est
`unknown` (raison `active_model_unknown`), et ce dont le LoRA a besoin est dit quand même. La table des modèles du serveur copie celle du client
(`MODEL_INFO.vramMin`) : un test échoue si elles divergent. Raisons : `size_mismatch`, `family_mismatch`, `comparison_incomplete`, `conflicting_info`,
`vram_low`, `requirement_unknown`, `active_model_unknown`.

**Ajouter une entrée au catalogue** : inspecter un dépôt (`try-lora-hub.mts`, ou `POST /inspect`), copier `catalogEntry`, la coller dans `lora-catalog.json`,
installer le LoRA, l'écouter, puis renseigner `verified`. `npx vitest run server/src/services/lora-catalog.test.ts` vérifie le fichier.

**Le fichier de métadonnées de l'auteur.** Certains auteurs publient `<poids>.metadata.json` (`schema_version: 1`) : mot déclencheur, échelle, étapes,
guidage et décalage recommandés, **modèle de base requis** (`AceStep v1.5 Turbo (2B)`), licence. Il est lu avec les poids et mis sur la fiche
(`card.sidecar`) et dans `lora_hub.json`. Il complète la licence et le modèle de base quand le dépôt n'en déclare pas (ordre : dépôt, étiquette
`license:`, fichier de métadonnées). C'est la parole de l'auteur, pas une vérité : son `sha256` et le nom du fichier de poids sont comparés à ceux
du Hub, et un fichier absent, illisible, trop gros ou faux n'empêche **jamais** une inspection ni une installation (il devient un avertissement) ;
son texte est nettoyé comme tout ce que l'auteur écrit. Un chemin de dossier d'auteur (`/root/checkpoints/acestep-v15-turbo`) est réduit à son
dernier segment. Peu d'auteurs en publient un : le catalogue devra donc porter ces informations lui aussi.

**Limites.** Exécuté une fois contre le vrai Hub (`ryanontheinside/lo_fi-acestep1.5-v1`, 88 Mo : installation et somme de contrôle vérifiées) ; le reste
est testé contre un faux Hub local (`services/lora-hub.fake.ts`) construit d'après cette forme réelle. Un LoRA d'un autre type que `LORA` (par exemple
LoKr) est refusé. « Licence non déclarée » est une réponse normale : celui-là n'en déclare aucune, ni dans le dépôt ni dans son fichier.

---

<a id="s41"></a>

## 41. Catalogue de LoRA : l'interface

Le bouton « Parcourir le catalogue » du panneau LoRA (`components/LoraPanel.tsx`) ouvre `components/LoraCatalogModal.tsx` : la liste du catalogue
(`/api/lora-hub/catalog`), un champ « lien Hugging Face » (`/inspect`, `/install`) et le suivi des installations (`/installs/:id`). Les appels, les
erreurs et toute la logique d'affichage sont dans `services/loraHub.ts`, sans React, pour être testés seuls.

**Le serveur envoie des codes, jamais des phrases.** Une raison de compatibilité (`size_mismatch`…) et une erreur (`catalog_checksum_mismatch`, `busy`…)
sont écrites dans la langue de l'utilisateur, avec les textes `loraHub*` des six langues. La phrase anglaise du serveur ne s'affiche que pour un code que
l'interface ne connaît pas. Le client garde le code et les détails d'une erreur (le wrapper `api()` de `services/api.ts` ne garde que « 409: message ») : il
en a besoin pour la liste des fichiers à choisir. `loraHub.test.ts` lit les codes du serveur (`new LoraHubError(…)`) et échoue si l'un d'eux n'a ni phrase ni
raison d'être traité ailleurs.

**Le modèle chargé** n'est cru que si le moteur est connecté ET prêt (`state === 'ready' && connected`), la règle que `CreatePanel` applique déjà. Pendant un
chargement, un déchargement ou une erreur, il est omis : le verdict est « Inconnu », dit une seule fois en haut de la fenêtre plutôt que sur chaque carte. La VRAM
vient de `/api/generate/system-info` (`vram_total`, en Go).

**« Utiliser »** sélectionne le LoRA dans la liste et règle l'échelle recommandée par l'auteur (limitée à 0–1, ce que le curseur peut montrer), **sauf si un LoRA est
déjà chargé** : le curseur agit alors sur celui-là. Le chargement reste le geste explicite du bouton « Charger », qui garde ses garde-fous (quantification…). Il
est refusé pour un LoRA incompatible (taille de modèle différente). Le mot déclencheur et les réglages affichés sous la liste viennent de `/api/lora-hub/installed`
(`lora_hub.json`) : un LoRA entraîné ici n'a pas ce fichier et n'a pas ce bloc.

**Pièges déjà rencontrés.** `LoraPanel` est rendu à chaque frappe de `CreatePanel` et passe de nouvelles fonctions à la fenêtre à chaque fois : les rappels
(`onClose`, `onInstalled`) et ce qu'on injecte (`api`, `readContext`) sont lus par référence, sinon le minuteur de progression est relancé à chaque rendu et ne
tire jamais. Un test de régression le garde. Les couleurs des raisons suivent la gravité de CHAQUE raison, pas le verdict de la carte.
La fenêtre est rendue dans `document.body` (un portail) : la colonne de gauche de la page de création est son propre contexte d'empilement, et un `z-50` écrit à
l'intérieur y restait sous la poignée qui redimensionne les deux colonnes, qui traversait alors la fenêtre. Les tests cherchent donc dans `document.body`, pas dans leur conteneur.

**Ajouter ou changer un texte** : les clés `loraHub*` des six `i18n/*.ts` ; `i18n/loraHubKeys.test.ts` vérifie qu'elles existent partout, avec les mêmes `{{marqueurs}}`,
sans copie de l'anglais, et que le français vouvoie.

**Limites.** Vérifié dans un vrai navigateur (Chromium) avec un faux serveur : thèmes clair et sombre, anglais, français, japonais, russe en écran étroit, mesure de
débordement dans les six langues. **Pas vérifié** : l'installation depuis l'interface contre le vrai Hugging Face, ni la fenêtre dans l'application entière. Les textes
japonais, coréen, russe et chinois ne sont pas relus par un locuteur natif ; le coréen et le chinois n'ont pas été regardés à l'écran. Les tailles restent en « MB »
dans toutes les langues, et les descriptions du catalogue sont le texte (anglais) de l'auteur.

**Charger un LoRA : ce que dit le moteur.** `POST /api/lora/load` répondait `200` avec `loaded: true` même quand le moteur répondait « ❌ Failed to load LoRA… » : le panneau
affichait « LoRA chargé » pour un LoRA absent, et le parent désactivait `thinking` et `useAdg`. Elle lit maintenant la réponse (`services/lora-engine-status.ts`) : un échec
annoncé donne un `422` avec le texte du moteur sans sa marque, et l'état n'est pas modifié (un LoRA déjà chargé le reste). L'erreur la plus courante est
`module name can't contain "."` : le moteur prend le **nom du dossier** pour le nom de l'adaptateur. La route ne l'attribue au dossier que si le moteur le dit ET que le dossier
a un point (jamais sur une supposition) ; elle nomme alors le dossier et propose le nom corrigé. Le texte du moteur est le `str()` d'une `KeyError` Python, donc le `repr()` du
message : l'apostrophe arrive avec une barre oblique inverse (`can\'t`), et la reconnaissance accepte les deux formes. (Ce message a longtemps été attribué au nom du fichier de
poids ; celui-là est renommé par `GET /api/lora/available`, et le message cite le dossier.)

**Réparer un dossier installé avec un point** : `mv lora_output/lo_fi-acestep1.5-v1 lora_output/lo_fi-acestep1_5-v1`. Le nom du dossier n'est écrit nulle part dans `lora_hub.json`,
et le catalogue retrouve le LoRA par son dépôt et son fichier : il reste « Installé ».

**Limites.** Seuls les échecs annoncés par « ❌ » ou « Failed to load » sont reconnus ; une autre formulation passerait encore pour un succès. `unload`, `scale` et `toggle` lisent aussi
un texte d'état et ne le contrôlent pas. Le renommage corrigé n'a pas été essayé avec le vrai moteur : il repose sur ce que dit son message d'erreur.

**Petite carte (mode flux, [§60](materiel.md#s60)), LoRA (2026-10-19).** Le DiT y est remplacé par des blocs qui passent un à un dans la carte : PEFT ne peut pas les envelopper. L'adaptateur est donc ajouté aux poids là où ils arrivent (`small_gpu_stream_lora.py`) : juste après la copie d'un bloc dans un emplacement de la carte (ou dans un bloc résident), `poids += force × alpha / r × (B @ A)` est calculé sur la carte en float32 puis arrondi une fois dans le poids. Les copies en RAM ne sont jamais modifiées : couper la LoRA, changer sa force ou la retirer ne fait que reconstruire les copies de la carte, sans copie des poids de base. Pris en charge : LoRA PEFT sur les couches linéaires des blocs du DiT (`layers.N.<module>.lora_A/B.weight`, avec `r`, `lora_alpha`, `use_rslora`, `rank_pattern`, `alpha_pattern`). Refusés, avec une raison : DoRA, poids transposés (`fan_in_fan_out`), LoKr Tucker. **LoKr (ajouté le 2026-11-02)** : un `lokr_weights.safetensors` (clés `lycoris_layers_N_<module>.lokr_w1 / lokr_w1_a / lokr_w1_b / lokr_w2 / lokr_w2_a / lokr_w2_b / alpha`) est accepté ; la modification de poids est `échelle × kron(w1, w2)` avec `échelle = alpha / dim` (1 quand les deux facteurs sont pleins), recalculée sur la carte en float32 à l'arrivée de chaque bloc, comme pour LoRA. Les modules jamais entraînés (changement exactement nul : les couches du MLP que LyCORIS enveloppe sans les entraîner) sont sautés, le message de chargement le dit. Vérifié contre ce que LyCORIS calcule réellement dans son `forward` (test sur CPU) ; attention, `get_diff_weight()` de LyCORIS applique l'échelle deux fois, ce n'est pas la référence. Avant cette date le message était « LoKr adapters are not supported in small-card mode ». **Changer la force pendant une génération (2026-11-02).** Le curseur de force appelle le moteur depuis un autre fil pendant que la génération calcule ; l'ancien code rendait alors la carte (`release_gpu`) sous les pieds de la génération : `CUDA error: an illegal memory access was encountered` dans `set_lora_scale`, génération perdue, moteur relancé automatiquement. Maintenant, si des blocs sont sur la carte, le changement est seulement noté (`pool.lora_dirty`) et la carte est rendue au début du pas suivant, par le fil qui calcule (`StreamPool.begin_call`, bloc 0) : le nouveau réglage s'applique au pas suivant (la génération en cours peut mélanger l'ancien et le nouveau pendant un pas). Vaut aussi pour la LoRA, le défaut existait avant LoKr. Les poids hors des blocs sont ignorés et comptés dans le message de chargement. Un seul adaptateur est actif à la fois, comme avec PEFT. Coût : les facteurs A et B (en bf16, épinglés en RAM) traversent le bus avec chaque bloc, quelques pour cent de plus. `GET /api/lora/status` renvoie toujours `small_gpu: true` en mode flux, mais ce drapeau ne sert plus qu'à cacher l'interrupteur de quantification : « Charger » reste actif et `POST /api/lora/load` interroge le moteur comme ailleurs. Si le journal ne montre pas `[small_gpu_stream] LoRA '…' loaded … targets in … blocks`, l'adaptateur n'a rien appliqué.

**Remplir le catalogue : candidats puis vérification** (2026-10-18). Le catalogue livré (`catalog/lora-catalog.json`) ne contient que des entrées épinglées (commit, somme de contrôle, fichier : un test le vérifie). Les LoRA pas encore vérifiés sont dans `catalog/lora-catalog.candidates.json` (même format, sans épingle, jamais proposés dans l'application). `npm run lora:verify` (depuis `app/server`, sur une machine qui joint huggingface.co ; `HF_TOKEN` pour un dépôt privé) fait pour chaque candidat : inspection (commit, fichier, taille, licence, type d'adaptateur, modèle de base lu), installation réelle dans un dossier temporaire avec le code du Studio (téléchargement, somme de contrôle, dossier attendu par le moteur), puis un résumé. Options : `--only id,id`, `--inspect-only`, `--shipped` (revérifier les épingles du catalogue livré), `--keep`, `--promote` (déplace les réussis dans le catalogue, épinglés, `verified` daté « not listened to » ; les échecs restent candidats). Un candidat dont le modèle de base n'est pas lisible (famille et taille) n'est pas promu : le script le dit. **Pas écouté** : « vérifié » veut dire téléchargé et conforme à la somme de contrôle, pas essayé en génération ; la note le dit. Le script a été essayé contre un faux Hub (sous-dossier, somme de contrôle absente, dépôt sans `adapter_config.json`, promotion) et pas encore contre le vrai. Le dépôt de Nekochu (LoHA, XL base) est écarté (seul le type LORA est installé) ; celui d'einaux (adaptateurs XL SFT redistribués, `model.safetensors` en sous-dossiers) aussi.

**Écran d'attente au démarrage (2026-10-18).** `SetupScreen` s'affiche aussi à un démarrage ordinaire : si la PREMIÈRE réponse de `/api/pipeline/status` que la page reçoit dit `starting` ou `loading_model` avec les modèles déjà sur le disque (`phase: 'loading'`), la fenêtre « Démarrage du moteur » reste jusqu'à `ready` (`nextGate(..., firstLook)` dans `services/setup-view.ts`). Page ouverte sur un moteur déjà prêt, ou redémarrage pendant que la page est ouverte : rien (le voyant de la barre latérale suffit). « Continuer sans attendre » la range pour la session.

**Mode petite carte et quantification.** Le formulaire de démarrage du moteur (lu via `/config`) garde `quantization = true` même en mode flux, où le moteur force l'absence de quantification : l'interrupteur « Quantification INT8 » s'affichait donc allumé, avec « désactivez-la pour charger un LoRA ». En mode flux, `quantization-status` répond `false` sans interroger le moteur, `toggle-quantization` répond `409`, et le panneau n'affiche ni l'interrupteur ni l'avertissement. Depuis le lot 5b du moteur v2, le Studio ne lit plus `/config` : le moteur tient ses réglages (`GET /v1/studio/service`), et la quantification coupée le reste après un changement de modèle, sauf vers un modèle XL en mode normal sur une carte de 10 Go ou moins, où elle revient.

**`launch-ace-step.sh`.** Le dossier du Studio vient de l'emplacement du script (`readlink -f`, donc aussi à travers un lien symbolique) ; plus de chemin `/home/<utilisateur>/…` écrit en dur.

**Fermer la page arrête le Studio (`--quit-on-close`, 2026-10-18).** Lancé depuis un raccourci sans fenêtre de terminal, le Studio ne pouvait pas être arrêté : fermer l'onglet laissait le serveur et le moteur tourner (et le moteur garde la carte graphique). `launch-ace-step.sh` passe maintenant `--quit-on-close` à `run.sh` (`run.bat` l'accepte aussi), qui exporte `STUDIO_QUIT_ON_CLOSE=true`. Chaque page ouverte garde une connexion `GET /api/presence` (flux d'événements, battement toutes les 15 s ; `app/services/presence.ts` côté page, `routes/presence.ts` et `services/presence.ts` côté serveur). Quand la dernière disparaît, le serveur attend 20 s (`STUDIO_QUIT_GRACE_MS` pour changer ; un rechargement ou un onglet rendormi revient dans ce délai), puis s'arrête comme avec Ctrl+C (moteur compris). Il ne s'arrête **pas** tant qu'une génération est en file ou en cours, qu'un entraînement tourne, qu'un modèle se télécharge ou qu'un LoRA s'installe depuis le Hub (`services/studio-busy.ts`) : il revérifie toutes les 30 s et le dit une fois dans le journal. Il ne s'arrête jamais si aucune page ne s'est jamais connectée (navigateur qui n'a pas pu s'ouvrir), et un ordinateur qui a dormi pendant le délai redonne un délai complet aux pages pour se reconnecter. Sans l'option, lancé à la main depuis un terminal, rien ne change. Plusieurs onglets ou appareils du réseau local : le Studio reste tant qu'un seul est ouvert. Le raccourci ne demande plus « Appuyez sur Entrée » après un arrêt normal, seulement après une erreur.

**`lora:verify` et `--promote`.** `--promote` écrit `catalog/lora-catalog.json` (entrées épinglées) ET vide d'autant `catalog/lora-catalog.candidates.json` : les DEUX fichiers sont à commiter (`git add app/server/catalog`). Une liste de candidats vide après un `--promote` est donc normale ; le script le rappelle.

---

<a id="s42"></a>

## 42. Modèles : la liste, la VRAM et le téléchargement

**Une seule table.** `services/model-downloads.ts` dit quels modèles DiT le Studio propose ET d'où chacun se télécharge (`MODEL_DOWNLOADS`, `LISTED_DIT_MODELS`). Avant, la liste
(`GET /api/generate/models`) était écrite en dur dans `routes/generate.ts` avec les seuls XL, et une seconde copie servait au téléchargement : les 2B (Turbo, SFT, Base) n'apparaissaient
dans aucun menu, et on ne pouvait pas les choisir depuis le Studio. Un test lit les deux côtés et échoue si la liste, la table de téléchargement, `MODEL_INFO` (client) ou l'ordre du menu divergent.

**Le Turbo 2B n'a pas de dépôt à lui** : c'est le dossier `acestep-v15-turbo/` du dépôt `ACE-Step/Ace-Step1.5`. Il est donc téléchargé avec `--include 'acestep-v15-turbo/*'` dans
`checkpoints/` (et non `--local-dir checkpoints/acestep-v15-turbo`, qui créerait un dossier de plus). Base et SFT ont chacun leur dépôt, dont les fichiers sont à la racine.
**SFT : disposition vérifiée** (téléchargé depuis le menu, le 2026-10-08) : `ACE-Step/acestep-v15-sft` met ses fichiers à la racine (`model.safetensors` en un seul fichier de 4,8 Go, `config.json`, `silence_latent.pt`, `configuration_acestep_v15.py`, `modeling_acestep_v15_base.py`, `apg_guidance.py`), comme Base.

**Le filtre par VRAM** (`utils/modelFit.ts`, `components/ModelMenu.tsx`). La mémoire de la carte vient de `/api/generate/system-info` (`vram_total`, en Go). Un modèle dont le `vramMin`
(`MODEL_INFO`) dépasse la mémoire de plus de 0,5 Go est replié derrière le lien « Afficher les modèles qui demandent plus de VRAM (N) » ; une fois déplié, chacun porte la note « Demande
12 Go de VRAM (vous en avez 8 Go) ». La marge de 0,5 Go existe parce qu'une carte « 8 Go » annonce 7,6 à 7,9 Go une fois le pilote servi. Rien n'est jamais refusé : `vramMin` est une
estimation (le déchargement CPU fait tourner des modèles plus gros, lentement), d'où un lien et non une interdiction.

**Ce qui n'est jamais masqué** : tout si la mémoire est inconnue (pas de carte NVIDIA, serveur pas encore démarré, requête en échec) ; un modèle absent de `MODEL_INFO` (personnalisé,
fusionné) ; le modèle sélectionné, le modèle chargé, et ceux déjà présents sur le disque.

**Ajouter un modèle** : une entrée dans `MODEL_DOWNLOADS` et `LISTED_DIT_MODELS`, une dans `MODEL_INFO`, une dans `FIXED_ORDER` de `ModelMenu.tsx`. Le test échoue tant qu'il en manque une.

**Limites.** Vérifié dans un vrai navigateur (Chromium) avec le vrai serveur et un faux `nvidia-smi` à 8 Go : liste, lien, notes, anglais et français, six langues sans débordement.
**Vérifié sur une vraie machine** (2026-10-08) : le téléchargement et la mise en mémoire de Turbo, Base et SFT depuis le menu, et le chargement d'un LoRA avec Base. **Pas examiné** : le réglage du moteur de langage propre à un 2B.
Le japonais, le coréen, le russe et le chinois ne sont pas relus par un locuteur natif. `services/acestep.ts` garde sa propre copie de `MODEL_HF_REPOS`, non touchée.

---

<a id="s43"></a>

## 43. Un modèle téléchargé après le démarrage ne se charge pas

**Constat** (Turbo 2B choisi dans le menu) : le téléchargement va au bout, mais le modèle ne se charge pas ; il faut relancer le serveur pour qu'il soit reconnu.

**Cause.** Le menu « Main Model Path » du moteur (`config_path`, `acestep/ui/gradio/interfaces/generation_service_config_rows.py`) est construit une fois, au démarrage, avec les dossiers
présents à ce moment-là. Gradio refuse toute autre valeur : `Value: acestep-v15-turbo is not in the list of choices: [...]`. Reproduit avec gradio 6.2.0 (la version épinglée par le
moteur) : sans `allow_custom_value`, l'appel est refusé ; avec, le même appel est accepté. `POST /api/generate/switch-model` répondait alors 500 « Model switch failed: … », et le menu
(`components/ModelMenu.tsx`) ignorait la réponse : rien n'expliquait l'échec. Cela touchait tout modèle ajouté après le démarrage, pas seulement le Turbo.

**Correctifs.** (1) `allow_custom_value=True` sur ce menu du moteur ; `server/src/services/engine-model-choices.test.ts` lit le fichier et échoue si la ligne disparaît (une mise à jour du
moteur depuis l'amont l'effacerait). (2) Le menu des modèles dit maintenant l'échec d'un téléchargement ou d'un changement de modèle (`modelDownloadFailed`, `modelSwitchFailed`), quinze secondes,
avec la raison renvoyée par le serveur (en anglais : c'est son texte). Avant, tout était silencieux.

**Limites.** Le correctif du moteur est validé sur un Gradio isolé, pas sur le vrai moteur : il faut redémarrer le moteur une fois pour qu'il le prenne, puis télécharger un modèle APRÈS ce
démarrage pour le voir fonctionner. Le moteur peut encore refuser un modèle pour une autre raison (dossier incomplet, mémoire) : le message le dira désormais. Les textes japonais, coréen, russe et
chinois ne sont pas relus par un locuteur natif.

---

<a id="s44"></a>

## 44. Modèle de langage (LM) : téléchargement à la demande

**Constat.** Le sélecteur du LM (`components/LmSettings.tsx`) proposait 0.6B, 1.7B et 4B, mais rien ne téléchargeait un LM depuis l'interface : le moteur ne le fait qu'à son démarrage, pour le LM par défaut
(`ensure_lm_model`, dans `acestep_v15_pipeline.py`), jamais par le chemin d'« Appliquer » (`init_service_wrapper`). Un LM absent du disque ne pouvait donc pas être choisi. Le menu du moteur pour
le LM (`lm_model_path`) a en plus les choix fixés au démarrage, comme celui du DiT (voir la section précédente) : Gradio refuse « … is not in the list of choices ».

**Ce qui est fait.** (1) `services/model-downloads.ts` a une seconde table, `LM_DOWNLOADS` : 0.6B et 4B ont leur dépôt ; le 1.7B est un dossier du dépôt principal `ACE-Step/Ace-Step1.5`
(`--include 'acestep-5Hz-lm-1.7B/*'`, environ 3,5 Go), comme le Turbo 2B. (2) La route de téléchargement n'applique PAS à un LM le post-traitement des DiT (renommage des poids, config empruntée au XL SFT). (3) `GET /api/generate/models`
renvoie aussi `lm_models` : un LM est « sur le disque » quand son dossier a un `config.json` ET des poids (un fichier ou plusieurs) ; un dossier à moitié téléchargé n'y est pas. (4) « Appliquer les
réglages du LM » télécharge d'abord un LM absent (avec progression), puis le charge (`services/lmSwitch.ts`, testé sans React) ; un échec s'affiche sous le bouton, quinze secondes. (5) Le sélecteur
ajoute « — non téléchargé » aux LM absents. (6) `allow_custom_value=True` sur le menu du LM du moteur ; un test lit le fichier (une mise à jour du moteur depuis l'amont l'effacerait).

**Ne rien deviner.** Tant que le serveur n'a pas dit ce qui est sur le disque (serveur plus ancien, réponse sans `lm_models`), aucune mention n'est ajoutée et rien n'est téléchargé : le chargement se fait comme avant.
Un flux de téléchargement coupé avant l'événement `done` n'est pas pris pour un succès.

**Pas de filtre par VRAM sur le sélecteur du LM** (décision de l'utilisateur) : les libellés disent déjà la mémoire de chacun, et les seuils n'ont pas été mesurés.

**Limites.** Validé avec le vrai serveur et le vrai navigateur, mais avec un téléchargement SIMULÉ et un moteur simulé. **Vérifié ensuite par l'utilisateur sur une vraie machine** (2026-10-08) : téléchargement depuis le sélecteur puis mise en mémoire du LM 1.7B (« LM=acestep-5Hz-lm-1.7B (pt) », sans redémarrage) et du LM 4B. Il faut redémarrer le moteur une fois pour qu'il
prenne la ligne `allow_custom_value`. Le texte d'aide du sélecteur (« Téléchargé automatiquement si absent ») était faux avant ce correctif ;
il ne l'est plus. Le japonais, le coréen, le russe et le chinois ne sont pas relus par un locuteur natif.

---

<a id="s53"></a>

## 53. Menu des modèles : « téléchargé » affiché à tort

**Symptôme (2026-10-14).** Le menu des modèles marquait `acestep-v15-base` comme « téléchargé », mais en le choisissant le moteur déclarait `DiT model 'acestep-v15-base' not found, starting auto-download...` et téléchargeait les 4,79 Go.

**Cause.** La route `GET /api/generate/models` considérait un modèle du registre comme téléchargé dès que son dossier existait dans `checkpoints/`, sans regarder son contenu. Un dossier vide ou resté d'un téléchargement interrompu suffisait. Le moteur, lui, cherche les poids.

**Correctif.** Le dossier doit contenir au moins un fichier `.safetensors`, comme pour les modèles trouvés par le balayage du disque. Un modèle dont le dossier est vide apparaît donc « non téléchargé » et le menu propose le téléchargement.

**Non vérifié sous Windows.** Le dossier vide de `acestep-v15-base` n'a pas été constaté directement (le téléchargement l'a rempli entre-temps) : c'est l'explication la plus simple du symptôme, pas une certitude.
