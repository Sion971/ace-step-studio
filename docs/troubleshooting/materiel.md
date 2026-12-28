# Dépannage — Petites cartes, processeur et VRAM

Fait partie du dépannage d'ACE-Step Studio : l'index de toutes les sections est
dans [`TROUBLESHOOTING.md`](../../TROUBLESHOOTING.md). Les numéros (§N) restent ceux
de l'ancien fichier unique, cités tels quels dans le code et le CHANGELOG.

---

<a id="s34"></a>

## 34. Profil matériel — modèle par défaut selon la VRAM

**Symptôme.** Sur une carte de 4 à 6 Go, le Studio échouait au premier lancement ou
ramait, et le modèle de langage restait activé alors qu'ACE-Step n'en propose aucun sous
6 Gio.

**Cause.** `run.sh` imposait `acestep-v15-xl-turbo-bf16` à tout le monde. Le Studio annonce
lui-même 8 Go minimum pour ce modèle (`vramMin` dans `app/shared/models.ts`), et la doc
d'ACE-Step classe les modèles XL « non pris en charge » sous 12 Go (`GPU_COMPATIBILITY.md`).
Le serveur, lui, active le LM par défaut (`INIT_LLM`).

**Correctif.** `install.sh` lit le GPU 0 (`nvidia-smi` : nom, VRAM, capacité de calcul),
**suggère** la famille du menu (capacité de calcul ≥ 7.5 : RTX 20xx et plus ; sinon anciennes
cartes ; `Entrée` l'accepte, un choix explicite l'emporte), calcule le palier ACE-Step et écrit
`hardware_profile.env`, que `run.sh` lit.

Le palier reprend **les seuils exacts** de `acestep/gpu_config.py::get_gpu_tier`
(`≤4`, `≤6`, `≤8`, `≤12`, `<15,5`, `<20`, `≤24` Gio). Les seuils sont vérifiés contre cette
fonction, extraite de leur code, sur 1 158 valeurs de VRAM : aucun écart.

**Quelle mesure de VRAM ?** ACE-Step lit `torch.cuda.get_device_properties(0).total_memory`, plus
**petit** que le `memory.total` de `nvidia-smi` : sur une RTX 5060, 7,609 Gio contre 7,960
(8151 Mio), soit 0,351 Gio (4,4 %). L'installateur affiche d'abord le palier d'après `nvidia-smi`
(PyTorch n'est pas encore installé) ; en fin d'installation, le profil enregistre le palier calculé
d'après **la mesure de PyTorch**, c'est-à-dire celui que le moteur verra (`HW_VRAM_TORCH_MIB`), avec
`nvidia-smi` en repli. La **classe nominale** (8 Go pour une « 8 Go », qui choisit le modèle par
défaut) reste calculée d'après `nvidia-smi` : un écart de 4 % ne doit pas faire passer une carte de
8 Go sous le seuil de 8 Go du Studio.

| VRAM | Palier | Modèle DiT par défaut | Modèle de langage |
|---|---|---|---|
| ≤ 4 Gio | 1 | `acestep-v15-turbo` (2B) | désactivé |
| 4–6 Gio | 2 | `acestep-v15-turbo` (2B) | désactivé |
| 6–8 Gio | 3 | XL Turbo BF16 si la VRAM *nominale* est ≥ 8 Go, sinon `acestep-v15-turbo` | activé |
| ≥ 8 Gio | 4 et plus | `acestep-v15-xl-turbo-bf16` | activé |

La VRAM nominale est la valeur arrondie : une carte « 8 Go » mesure 7,96 Gio et reste
dans la classe 8. **Pour une carte de 8 Go ou plus, rien ne change** : seules les cartes
sous 8 Go reçoivent un autre défaut.

**Priorités.** Un `DEFAULT_MODEL` ou un `INIT_LLM` déjà défini dans l'environnement l'emporte,
puis `ACE-Step-1.5/.env`, puis le profil, puis l'ancien défaut. Sans `hardware_profile.env`
(installation existante), le comportement est strictement l'ancien. Le fichier est propre à
la machine (ignoré par git) : relancer `install.sh` pour le refaire.

**Sécurité.** Le profil est lu par `source` : le nom du GPU est restreint à un jeu de
caractères sûr (lettres, chiffres, espace, `._+()/-`), sinon un nom contenant `$(…)` s'exécuterait.

**Garde-fou Blackwell.** Une RTX 50xx exige un pilote 570 ou plus (CUDA 12.8 : ≥ 570.26) ;
la pile CUDA 13.0 demande 580 ou plus. Sous 570, aucune pile ne fonctionne : l'installateur le
dit avant d'installer et demande confirmation pour continuer (voir aussi les planchers du [§33](installation.md#s33)).

**Limites.**
- **Le modèle de langage (LM) n'est pas choisi par le profil.** Le Studio démarre avec le 0.6B,
  sauf si `ACE-Step-1.5/.env` en demande un autre : `LM_MODEL=acestep-5Hz-lm-1.7B` (ou
  `ACESTEP_LM_MODEL_PATH`, celui que documente `.env.example` ; `LM_MODEL` l'emporte si les deux
  sont là), et `LM_BACKEND` pour le moteur (`pt` par défaut). Voir `services/lm-startup.ts` et
  `services/pipeline-manager.ts`. Le menu du LM de l'interface change de modèle sans redémarrer,
  mais ce choix ne survit pas au prochain lancement : pour un choix durable, c'est le `.env`.
  `HW_DEFAULT_MODEL` choisit le DiT, pas le LM. Pour un autre DiT au démarrage, même principe dans `ACE-Step-1.5/.env` :
  `DEFAULT_MODEL=acestep-v15-xl-merge-sft-turbo` (ou `ACESTEP_CONFIG_PATH`, celui de `.env.example` ; `DEFAULT_MODEL`
  l'emporte si les deux sont là), qui remplace le modèle du profil (`hw_dit_from_config_path` dans `hardware-mode.sh`,
  et `run.bat`) ; la taille de LM recommandée par ACE-Step pour le
  palier est notée dans le profil (`HW_ACE_RECOMMENDED_LM`) à titre informatif seulement, rien ne
  la lit au démarrage. Le moteur liste moins de LM que la carte n'en supporte en pratique (palier 3,
  8 Go : 0.6B seul ; le 1.7B y tourne pourtant) : il avertit, mais charge le modèle demandé.
- Pour les paliers 3 et 4, garder `xl-turbo-bf16` s'écarte du tableau amont (XL non pris en
  charge sous 12 Go) : c'est le choix du Studio, validé en pratique sur 8 Go.
- **Téléchargement des modèles.** Il se déclenche au premier lancement, dans ACE-Step
  (`initialize_service` : paquet principal, puis DiT demandé ; le LM seulement s'il est actif),
  pas dans `run.sh`. Le menu des modèles de l'interface télécharge les DiT (XL et 2B) et, depuis le sélecteur du LM, les LM ; `download_model.sh` est supprimé, le menu le remplace.
  Le profil règle donc ce qui est téléchargé : DiT par défaut, LM actif ou non. Composition
  **mesurée** du dépôt `ACE-Step/Ace-Step1.5` (tailles en Go décimaux, comme les affiche Hugging Face) :
  turbo 2B 4,79 Go, LM 1,7B 3,76 Go, encodeur de texte 1,20 Go, VAE 0,34 Go ; le LM 0,6B a son
  propre dépôt.

  Trois défauts du téléchargeur embarqué (`ACE-Step-1.5/acestep/model_downloader.py`, modifié au
  portage Linux), constatés en simulant le premier lancement avec le vrai code : (1) le DiT turbo
  2B n'était **jamais** téléchargé — le paquet principal l'exclut, et `ensure_dit_model` répondait
  « Main model is available » sans regarder les poids : le chargement échouait sur toute carte de
  moins de 8 Go ; (2) le LM 1,7B, inutilisé par le Studio, était téléchargé pour tout le monde ;
  (3) le paquet principal exigeait le LM 0,6B, absent de ce dépôt : jamais « complet » quand le LM
  est désactivé, donc un appel réseau à chaque lancement et un échec hors ligne. Corrigé : le
  paquet principal se réduit au VAE et à l'encodeur de texte ; le turbo 2B et le LM 1,7B se
  téléchargent à la demande (`download_main_subfolder`). Volume du premier lancement (en Go décimaux ; le profil, lui, raisonne en Gio de VRAM) :

  | Profil | Avant | Après |
  |---|---|---|
  | ≤ 6 Gio (turbo 2B, sans LM) | 5,3 Go, DiT absent : échec | ≈ 6,3 Go |
  | 6–8 Gio (turbo 2B, LM 0,6B) | 6,5 Go, DiT absent : échec | ≈ 7,5 Go |
  | ≥ 8 Gio (XL BF16, LM 0,6B) | ≈ 15,8 Go | ≈ 12,0 Go |

  Le LM 0,6B (≈ 1,2 Go) est une estimation (0,6 milliard de paramètres sur 2 octets) ; le XL BF16
  (9,3 Go) est la taille annoncée par le Studio. Validé par un vrai téléchargement du DiT 2B
  (6,3 Go mesurés : paquet principal en 14 fichiers sans turbo ni LM 1,7B, puis le turbo seul). Le chemin ModelScope, inchangé, télécharge le dépôt
  entier. Contournement manuel, si besoin :
  `hf download ACE-Step/Ace-Step1.5 --include "acestep-v15-turbo/*" --local-dir ACE-Step-1.5/checkpoints`.
- Logique simulée avec un `nvidia-smi` factice (18 cartes, parcours de menu, priorités de
  `run.sh`) ; non passée sur une machine réellement équipée d'une petite carte.

---

<a id="s35"></a>

## 35. Mode processeur (option 3) — temps mesurés et délai de génération

**Mesures** (une seule machine : portable ASUS X570ZD, Ryzen, 14 Gio de RAM ; la carte GTX 1050 de 2 Gio
n'est pas utilisée ; DiT turbo 2B quantifié en int8, 8 pas, sans modèle de langage) :

| Durée demandée | Temps total | Diffusion | Décodage du VAE |
|---|---|---|---|
| 14 s | 3 min 40 s | 112 s (14 s par pas) | ≈ 78 s |
| 29 s | 6 min 41 s | 185 s (23 s par pas) | ≈ 180 s |

Soit environ 14 à 16 fois la durée de l'audio, avec environ 8,5 Go de mémoire résidente. Le démarrage prend
une minute lorsque les modèles sont déjà là. Ces chiffres ne se généralisent pas à d'autres processeurs.

**Symptôme — « NOT ENOUGH GPU MEMORY » sur une machine sans GPU.** ACE-Step coupe toute génération au bout de
`ACESTEP_GENERATION_TIMEOUT` secondes (600 par défaut) et son message de dépassement parle de VRAM (« … the GPU
ran out of VRAM or the diffusion loop stalled »). Le Studio testait le mot « VRAM » pour afficher
« NOT ENOUGH GPU MEMORY », donc un simple délai dépassé était présenté comme un manque de mémoire. Une première
génération de 30 s a été coupée après 9 min 30 s de diffusion ; le même extrait a ensuite pris 3 min de
diffusion. La cause de cette lenteur initiale est inconnue : c'est un argument pour une limite large plutôt
que serrée.

**Correctif.**
- `install.sh`, en option CPU, écrit `HW_MODE="cpu"` et `HW_GENERATION_TIMEOUT=3600` dans `hardware_profile.env` ;
  `run.sh` l'exporte vers `ACESTEP_GENERATION_TIMEOUT`, **sauf** si la variable est déjà définie (environnement
  ou `ACE-Step-1.5/.env`, qui l'emportent). Le bandeau indique « mode processeur » et le délai.
- Le Studio distingue désormais un délai dépassé d'un manque de mémoire (`services/generation-errors.ts`) et
  explique la marche à suivre.

**Installation existante en mode processeur** : relancer `./install.sh`, ou ajouter
`ACESTEP_GENERATION_TIMEOUT=3600` dans `ACE-Step-1.5/.env`, ou le poser avant `./run.sh`.

**Limites.** Une heure est une valeur générale : elle couvre les extraits courts mesurés, pas des durées de
plusieurs minutes, dont le temps croît plus vite que la durée de l'audio. À relever au besoin. Les autres
processeurs n'ont pas été mesurés.

**Un délai dépassé n'arrête pas le calcul.** ACE-Step le dit lui-même (« the CUDA operation may still be
running in the background ») : le calcul se poursuit après le message. Mesuré avec un délai forcé à 60 s : le
premier calcul, déclaré en échec à 21:02:25, s'est terminé à 21:03:45, alors que la demande suivante
tournait déjà depuis 21:03:17. Les deux se chevauchent. Après un délai dépassé, attendre la fin du premier
calcul avant d'en lancer un autre.

---

<a id="s36"></a>

## 36. Cartes Pascal (GTX 10xx) — « Cannot set version_counter for inference tensor »

**Symptôme.** L'installation et le démarrage réussissent (« DiT model initialized successfully »,
« Pipeline Ready! »), puis la première génération échoue :

```
RuntimeError: Cannot set version_counter for inference tensor
  ... init_service_memory_transfer.py ... _move_module_recursive
  ... torchao/quantization/linear_activation_quantized_tensor.py ... _apply_fn_to_data
```

**Cause** (reproduite et confirmée sur une GTX 1050, `torch 2.11.0+cu126`, `torchao 0.17.0`). ACE-Step impose
la quantification `w8a8_dynamic` aux cartes dont la capacité de calcul majeure est inférieure à 7 (Pascal et
antérieures ; Turing et Volta prennent `int8_weight_only`). torchao enveloppe alors les poids dans un
`LinearActivationQuantizedTensor`, que `_is_quantized_tensor` ne reconnaissait pas : il ne connaissait que
`AffineQuantizedTensor`. Le déplacement du DiT vers le GPU se fait dans `torch.inference_mode()` (`service_generate`
est décorée `@torch.inference_mode()`) : ces poids prenaient la branche générique `param.data.to(device)`, qui
échoue. Le même code existe dans ACE-Step amont.

**Preuve** (`pascal_quant_move_test.py`, petit modèle de 4 blocs, code réel d'ACE-Step, GTX 1050) :

| Cas | Déplacement | Calcul sur le GPU |
|---|---|---|
| `int8_weight_only`, code tel quel (contrôle) | OK | OK (0,45 % d'écart) |
| sans quantification (contrôle) | OK | OK (0,08 %) |
| `w8a8_dynamic`, code tel quel | **échec** (l'erreur ci-dessus) | — |
| `w8a8_dynamic`, type reconnu comme quantifié | OK | OK (0,86 %) |
| `w8a8_dynamic`, déplacement hors mode inférence | OK | OK (0,86 %) |
| les deux ensemble | OK | OK (0,86 %) |

`w8a8_dynamic` calcule donc correctement sur Pascal : seul le déplacement échouait.

**Correctif.** `_is_quantized_tensor` reconnaît aussi `LinearActivationQuantizedTensor`, ce qui envoie ces poids
vers `_move_quantized_param` (`_apply_fn_to_data`), comme pour `int8_weight_only`. Des trois corrections qui
fonctionnent, c'est la plus petite : elle ne change que le déplacement de ce type de poids, dans le contexte
exact du vrai lancement. Tests : `init_service_quantized_move_test.py` (reconnaissance du type ; déplacement
processeur → GPU → processeur → GPU dans `torch.inference_mode()`, avec un calcul après chaque aller).

**Limites.** Le test de preuve utilise un petit modèle, pas le DiT complet : la GTX 1050 testée n'a que 2 Gio et
ne peut pas le charger (le budget d'ACE-Step compte environ 4,7 Go pour le DiT 2B en bf16, et le contexte CUDA
s'y ajoute). Une carte Pascal de 4 Go ou plus reste à tester pour de bon. Turing et Volta n'empruntent pas ce
chemin, d'après le code, et n'ont pas été testés.

---

<a id="s50"></a>

## 50. Windows : modèle par défaut selon la VRAM (profil matériel sous Windows)

**Symptôme (2026-10-13).** Sur un PC sans GPU NVIDIA (Ryzen 5 5600G, option 3 « CPU »), `run.bat` lançait le moteur avec `marcorez8/acestep-v15-xl-turbo-bf16` (XL BF16, environ 9 Go) et le modèle de langage activé. Le premier lancement télécharge alors ce modèle inutilement et dépasse le délai de démarrage de 5 minutes. Cause : seul `install.sh` écrivait `hardware_profile.env` ([§34](#s34), [§35](#s35)) ; `run.bat` imposait le XL à tout le monde.

**Correctif.** `write-hardware-profile.py` (racine) applique les règles de [§34](#s34) et écrit `hardware_profile.env` : palier ACE-Step d'après PyTorch (repli `nvidia-smi`), XL Turbo BF16 si la VRAM nominale est d'au moins 8 Go, sinon `acestep-v15-turbo` (2B), modèle de langage désactivé aux paliers 1 et 2, et en mode processeur délai de génération porté à 3600 s. `install.bat` l'appelle en fin d'installation. `run.bat` le lit, et le crée lui-même s'il manque (installation existante : un simple `git pull` suffit, sans réinstaller). Priorités : `DEFAULT_MODEL` déjà défini, puis `ACE-Step-1.5\.env`, puis le profil, puis l'ancien défaut. Pour une carte de 8 Go ou plus, le modèle reste `marcorez8/acestep-v15-xl-turbo-bf16` : rien ne change.

**Autres changements.** `ACE-Step-1.5/.env.example` explique que le Studio choisit le modèle ; la route `/system-info` ne relance plus `nvidia-smi` qu'une fois par minute quand il est absent et n'affiche plus l'erreur de `cmd` (des centaines de lignes « nvidia-smi n'est pas reconnu » dans le journal).

**Non vérifié sous Windows.** La logique Python est testée sous Linux avec un faux `nvidia-smi` (RTX 5060, GTX 1650, RTX 4090, mode CPU, sans `nvidia-smi`). Les lignes ajoutées à `run.bat` et `install.bat` ne sont contrôlées que par lecture. Le DiT 2B sur ce processeur n'a pas été mesuré ; les temps de [§35](#s35) (14 à 16 fois la durée de l'audio) viennent d'un autre portable.

---

<a id="s60"></a>

## 60. Petite carte graphique (2 Go) : mode « flux »

**Contexte (2026-10-18).** Une carte de 2 Go (GTX 1050…) ne contient pas le DiT (1,6 milliard de paramètres), et le mode « GPU » d'ACE-Step pour le palier 1 (int8 + déport sur le processeur) ne tient pas à cette taille : l'installation se faisait en « CPU seul » et la carte restait inutilisée (30 s de musique en 7 min 8 s sur un portable Ryzen + GTX 1050). Mesures de départ (scripts hors dépôt, GTX 1050 2 Go, 30 s d'audio) : une étape du DiT 12,7 s sur le processeur contre 1,26 s en flux ; décodage audio 170 s contre environ 10 s (tuiles de 96 images).

**Principe.** `HW_MODE=stream` (écrit par `install.sh` ou `write-hardware-profile.py` quand PyTorch voit 3 Go ou moins sur une carte NVIDIA et qu'un PyTorch CUDA est installé). Le serveur lance alors le moteur avec `ACESTEP_SMALL_GPU_STREAM=1`. Le moteur reste en mode processeur (encodeur de texte, échantillonneur, DCW). Les calculs lourds passent par la carte : les 24 blocs du DiT, un par un (poids en RAM en bfloat16, deux emplacements float32 sur la carte, copie du bloc suivant pendant le calcul du courant), les couches de l'encodeur de conditions (voir plus bas) et le décodage audio (VAE en float32, tuiles de 96 images, recouvrement 16). Avant le décodage, les emplacements du DiT sont libérés pour rendre la place au VAE. Code : `ACE-Step-1.5/acestep/core/generation/handler/small_gpu_stream.py` ; points d'accroche : `init_service_setup.py` (appareil `cpu`, pas de quantification), `init_service_loader.py` (remplacement des blocs), `vae_decode.py` (décodage sur la carte), `lora/lifecycle.py` (LoRA refusés).

**Pour passer une machine existante dans ce mode.** Relancer `./install.sh` (Windows : `install.bat`) et choisir l'option GPU (Pascal : « GTX 10xx » = CUDA 12.6), pas « CPU uniquement » : il faut un PyTorch CUDA. Le profil est réécrit tout seul. `STUDIO_SMALL_GPU=off` avant l'installation garde l'ancien comportement.

**Limites.** LoRA possible depuis le 2026-10-19 (voir plus haut), LoKr depuis le 2026-11-02. Pochettes IA locales seulement à partir de 6 Gio de carte (`STUDIO_COVERS_ON_STREAM=on` ou `off` force la réponse ; sous 6 Gio la carte est gardée pour le modèle de musique, texte dédié). Les morceaux longs demandent plus de VRAM pour les activations : environ 0,8 Go pour 30 s ; en cas de « CUDA out of memory » dans un bloc, le journal le dit (`[small_gpu_stream]`) : réduire la durée. Le décodage audio peut aussi se régler avec `ACESTEP_STREAM_VAE_CHUNK` (défaut 96 ; 64 si la carte est juste, 128 mesuré à la limite sur 2 Go). `ACESTEP_STREAM_CPU_DTYPE=float32` garde les poids en float32 en RAM (6 Go au lieu de 3, aucun arrondi).

**Encodeur de conditions (ajout du 2026-10-18).** Les couches de l'encodeur de conditions (paroles : 8, timbre : 4) et celles du tokenizer / détokenizer audio (2 + 2) passent aussi par la carte, dans un second groupe d'emplacements (environ 0,4 Go, créés au moment de l'encodage puis rendus avant le DiT et le décodage). Quand le morceau n'est pas une reprise (cover), le moteur saute en plus le tokenizer et le détokenizer : leur résultat était jeté par `torch.where(is_covers > 0, …, src_latents)`, donc le résultat est identique. Les reprises, les indices précalculés et les codes audio gardent le chemin complet. Le journal écrit `condition encoder streamed` au démarrage ; si l'encodeur ne peut pas être mis en flux il écrit `could not stream the condition encoder …` et reste sur le processeur (le DiT reste en flux). Le texte (Qwen3-Embedding) reste sur le processeur (environ 3 s). À regarder dans le journal de génération : `encoder_time_cost` (17,8 s avant cette optimisation sur GTX 1050).

**Cartes de 6 à 8 Go, en option (ajout du 2026-10-18).** Le même flux peut servir à une carte qui ne contient pas le DiT en entier (un modèle XL pèse environ 9,3 Go en bf16 : trop pour 8 Go avec le reste). Deux variables, absentes par défaut, donc la GTX 1050 ne change pas : `ACESTEP_STREAM_COMPUTE=bfloat16` (la carte calcule en bf16, le format des checkpoints, au lieu de float32 ; une carte Turing ou plus récente le fait nativement, pas une Pascal) et `ACESTEP_STREAM_RESIDENT=auto` ou un nombre de blocs (les premiers blocs restent sur la carte, seuls les autres traversent le bus à chaque étape ; `auto` en garde autant que la mémoire libre le permet, moins `ACESTEP_STREAM_RESERVE_GB`, 2,5 par défaut, laissés aux activations ; si tout tient, il n'y a plus de flux du tout). Pour essayer : `HW_MODE=stream ACESTEP_STREAM_COMPUTE=bfloat16 ACESTEP_STREAM_RESIDENT=auto ./run.sh` (Windows : trois `set` avant `run.bat`) ; pour garder le réglage, mettre les trois lignes dans `ACE-Step-1.5/.env`. Le journal du moteur dit alors `computed in bfloat16 on the card, resident blocks: auto` puis, à chaque génération, `N of 24 blocks stay on the card`. Si la carte manque quand même de mémoire au milieu d'un bloc (morceau long), les blocs résidents sont divisés par deux, le bloc est rejoué et le nombre plus bas est gardé jusqu'au redémarrage (`the card ran out of memory: N block(s) stay resident from now on`). Il faut environ 10 Go de RAM libre pour le DiT XL (la copie bf16 des blocs). **Limites :** le moteur reste sur le processeur, donc le modèle de langage 5 Hz et l'encodeur de texte y tournent comme en mode flux ordinaire (rien n'a été changé de ce côté) ; l'interface affiche les textes du « mode petite carte ». **Mesuré sur une RTX 5060 8 Go (2026-10-19), 179 s de musique, LoRA appliquée à la volée (voir « Petite carte (mode flux, [§60](#s60)), LoRA ») :** DiT Turbo avec LoRA 4,1 à 4,3 s, 24 blocs sur 24 restent sur la carte, aucun surcoût. DiT XL sans LoRA, 22 blocs sur 32 résidents : 9,1 à 9,3 s (19,2 Go transférés à 5,4 Go/s, calcul 6,1 à 6,2 s, attente 2,1 à 2,2 s). DiT XL avec LoRA, 22 blocs sur 32 : 9,8 s (la copie vers la carte passe à 4,0 s à 4,8 Go/s, attente 2,7 s), soit environ 0,6 s de plus (6 % du DiT, moins de 1 % de la génération complète). Une première génération avec LoRA garde moins de blocs résidents (19 sur 32 : 10,6 s ; 21 sur 32 : 10,0 s). **Pas encore mesuré :**  l'équivalence des sorties (blocs résidents de 0 à tous, nombre de blocs pair ou impair, calcul bf16, repli sur manque de mémoire) est vérifiée sur le processeur par 12 tests ; la vitesse dépend du PCIe de la carte mère (une 5060 a 8 lignes : en PCIe 3.0, le bus devient vite le goulot) et se juge en comparant le temps total d'un morceau de 30 s avec chaque réglage, puis à l'oreille avec la comparaison A/B.

**Lire la ligne de statistiques (ajout du 2026-10-18).** Après chaque génération, le moteur écrit une ligne `[small_gpu_stream] DiT N block runs in X s | weights: … | on the card: … | activations: … | resident blocks …`. `weights … GB streamed in … s of copying (… GB/s, pinned RAM: yes/NO)` : les poids qui ont traversé le bus et le débit mesuré pendant les copies. Un débit autour de 4 Go/s ou moins, ou `pinned RAM: NO`, veut dire que la RAM n'est pas verrouillée (voir `ulimit -l` et la RAM libre ; un avertissement est aussi écrit au démarrage) ou que le bus est lent (PCIe 3.0, peu de lignes). `waiting for weights` : temps où la carte attendait un bloc, donc le bus est le goulot ; garder plus de blocs sur la carte (`ACESTEP_STREAM_RESERVE_GB` plus bas) le réduit. `computing` : temps de calcul réel sur la carte ; s'il domine, ni le bus ni les résidents ne changeront grand-chose (c'est le moment de regarder l'attention, SDPA au lieu de FlashAttention 2). `activations: to the card / back` : temps passé à envoyer les activations à la carte et à les ramener à chaque bloc (temps du processeur) ; s'il est grand, garder les activations sur la carte serait la bonne optimisation. `resident blocks … loaded in …` : le coût de remettre les blocs résidents sur la carte au début de chaque génération. `ACESTEP_STREAM_STATS=0` supprime la ligne et les mesures.

**Comparer le mode flux et le mode normal (ajout du 2026-10-18).** À seed égal, le mode flux ne donnait pas le même morceau que le mode normal : dans ce mode le moteur tourne sur le processeur, et le bruit de départ était tiré par le générateur du processeur (float32) au lieu de celui de la carte (bfloat16). Il est désormais tiré sur la carte, comme en mode normal (ligne `starting noise drawn on the card` au démarrage) : avec la même seed, les deux modes partent du même point et leurs morceaux se ressemblent, ce qui permet une comparaison à l'oreille. `ACESTEP_STREAM_NOISE=cpu` rétablit l'ancien tirage. Pour vérifier que le flux lui-même ne dégrade pas le calcul, mettre `ACESTEP_STREAM_CHECK=1` dans `ACE-Step-1.5/.env` et lancer UNE génération courte (30 s ; le processeur est lent) : chaque bloc calculé sur la carte est recalculé sur le processeur en float32, et le journal donne `self-check DiT: … worst relative difference … -> OK` (ou `SUSPECT`), puis les écarts bloc par bloc, et la même chose pour l'encodeur de conditions. En calcul float32 l'écart doit être de l'ordre de 0,0001 % ; en bf16, de 0,3 à 1,5 % par bloc (arrondi du format ; la limite est 5 %). Un écart bien plus grand veut dire que le flux change les chiffres : envoyer la ligne. Retirer la variable ensuite, elle ralentit la première génération d'une à deux minutes.

**Activations qui restent sur la carte (ajout du 2026-10-18).** Un bloc passe désormais son résultat au suivant directement sur la carte, et les entrées communes à tous les blocs d'une étape (masques, positions, conditionnement) ne sont envoyées qu'une fois par étape, au lieu d'un aller-retour par le processeur à chaque bloc. Dans la ligne de statistiques, `activations: to the card / back` doit donc tomber à quelques dixièmes de seconde, et `N block runs in X s` (durée du premier au dernier bloc de la génération) se rapprocher de `computing + waiting for weights`. Le résultat est identique bit à bit à l'ancien fonctionnement. Si un morceau sort différent, ou si une erreur parle de tenseurs sur `cpu` et sur `cuda`, mettre `ACESTEP_STREAM_ACTIVATIONS=cpu` dans `ACE-Step-1.5/.env` rétablit l'ancien aller-retour, et envoyer l'erreur.

**Tuiles du décodage audio adaptatives (ajout du 2026-10-18).** Le décodage audio (VAE) découpe le morceau en tuiles qui se recouvrent un peu ; plus elles sont grandes, moins le recouvrement coûte. La taille suit désormais la mémoire libre de la carte une fois le DiT rendu (jusqu'à 256 images de latents, 96 sur une carte de 2 Go), sauf si `ACESTEP_STREAM_VAE_CHUNK` fixe une valeur. Le journal donne : `VAE decode on … (float32, tiles of N frames, … GB free)` au début, puis `VAE decode done in X s with tiles of N frames, peak Y GB on the card`. Si la mémoire manque, le décodage recommence avec des tuiles deux fois plus petites (jusqu'à 96) au lieu de renvoyer tout le morceau au processeur ; un message `VAE decode: out of memory with tiles of N frames` le signale. Les tuiles voisines sont coupées à d'autres endroits qu'avant : le son peut différer de l'ancien par des arrondis seulement. Pour revenir à l'ancien découpage, mettre `ACESTEP_STREAM_VAE_CHUNK=96` dans `ACE-Step-1.5/.env`.

**Moins de nettoyages mémoire entre les étapes (ajout du 2026-10-18).** Dans le journal, chaque ligne `Loading … to cpu` / `Offloading … to CPU` était suivie d'une pause d'environ 0,35 s : le moteur lançait à chaque fois un ramasse-miettes et un `malloc_trim` sur ~20 Go de mémoire, alors qu'en mode flux le moteur reste sur le processeur et que ces « chargements » ne déplacent rien (`delta: +0 MB`). Une dizaine de pauses par génération, soit environ 3,5 s. En mode flux, ces contextes ne nettoient plus ; un seul nettoyage reste, à la fin du DiT. Les autres modes ne changent pas. Si la mémoire du système (RSS) monte d'une génération à l'autre au point de gêner, le signaler avec les lignes `RSS:` du journal.

**Attention du DiT sans masque (ajout du 2026-10-18).** Jusqu'ici chaque couche recevait un masque complet N x N : tout à zéro pour les couches « pleines » et la cross-attention, une bande de ±128 jetons pour les couches « fenêtre » (une sur deux). Un masque interdit les noyaux d'attention rapides, et la bande était calculée comme un tableau entier (à 179 s, 11 % seulement servent). En calcul bf16, les copies de blocs sur la carte utilisent maintenant une attention sans masque : `flash_attn` s'il est installé (la fenêtre est donnée au noyau), sinon SDPA sans masque pour les couches pleines et une attention par bandes en opérations torch pour les couches fenêtre. Le journal dit au démarrage : `DiT attention without masks (flash_attn, window in the kernel)` ou `(torch operations, banded for the sliding layers)`. La sonde sur une RTX 5060 donnait, pour un morceau de 179 s, 8,4 ms -> 2,2 ms d'attention par bloc, soit environ 1,6 s par génération ; presque rien à 30 s (copie des poids). La sortie ne change que par l'arrondi bf16 (la sonde mesurait 2,2e-3 d'erreur relative pour toutes les variantes, la méthode actuelle comprise). Si `flash_attn` échoue en cours de route, un avertissement est écrit et l'attention continue en opérations torch jusqu'au redémarrage. Pour revenir aux masques d'avant : `ACESTEP_STREAM_ATTENTION=off` dans `ACE-Step-1.5/.env`. Ne s'applique pas au calcul float32 (cartes de 2 Go), qui garde le chemin d'origine. Avec `ACESTEP_STREAM_CHECK=1`, l'auto-contrôle donne au calcul de référence sur le processeur le masque de bande que le chemin d'origine aurait construit : l'écart doit rester dans la limite bf16.

**Où va la mémoire de la carte (ajout du 2026-10-18).** Le nombre de blocs gardés sur la carte dépend de la mémoire libre au moment où le DiT démarre ; sur une RTX 5060 il passe de 21 (démarrage) à 20 puis 18 (deuxième génération), et reste à 18. Pour voir où partent ces ~0,7 Go, mettre `ACESTEP_STREAM_MEMORY=1` dans `ACE-Step-1.5/.env`, redémarrer, faire deux ou trois générations courtes puis envoyer le journal. Chaque ligne `[small_gpu_stream] card memory (…)` donne : `free X of Y GB` (libre sur la carte), `torch in use … idle cache …` (ce que torch utilise et ce qu'il garde en réserve inutilisée), puis `this program … GB (torch + CUDA context), other programs … GB` (ce que le pilote attribue à ce programme, contexte CUDA compris, et ce qui reste pour les autres programmes : navigateur, bureau…). Si `other programs` monte d'une génération à l'autre, ce n'est pas le Studio ; si `idle cache` est grand, la mémoire est en réserve chez torch et peut être rendue ; si `this program` monte sans que torch en utilise davantage, ce sont des tampons du pilote ou des noyaux. Retirer la variable ensuite : elle appelle `nvidia-smi` à chaque point (quelques dizaines de ms).

**La carte perdait ~0,3 Go après le premier morceau (ajout du 2026-10-18).** Le journal de mémoire (`ACESTEP_STREAM_MEMORY=1`) a montré que `torch in use` passait de 0,03 à 0,35 Go après le premier décodage audio et y restait, ce qui faisait passer les blocs résidents de 20 à 18. Cause : les convolutions du décodeur audio utilisent `weight_norm` (version à crochets), qui garde le poids calculé à chaque passage comme simple attribut ; `.to("cpu")` ne déplace que les paramètres et les tampons, ces copies restaient donc sur la carte tant que le Studio tournait. Elles sont maintenant ramenées au processeur juste après le décodage (le passage suivant les recalcule). Pour vérifier : avec `ACESTEP_STREAM_MEMORY=1`, la ligne `card memory (after the audio decoding)` doit montrer `torch in use` autour de 0,03 à 0,05 GB et le journal `20 of 32 blocks stay on the card` à chaque génération. Le gain attendu est modeste : environ 0,4 s sur un morceau de 30 s (moins de poids à copier), presque rien sur 179 s. Si le message `could not free the VAE leftovers` apparaît (niveau debug), envoyer la ligne.

**La carte repassait 2 à 3 fois l'encodeur de conditions (ajout du 2026-10-18).** Le journal de mémoire montrait trois fois `start of a generation` / `after the condition encoder` par morceau, soit environ 2 s sur 12,7 s à 30 s. Le moteur appelle `prepare_condition` dans `_execute_service_generate_diffusion`, puis dans `generate_audio`, puis une troisième fois pour la condition « sans cover » quand la force de cover est sous 1 (le Studio envoie 0,40 par défaut). Une passe dont les arguments sont strictement égaux à ceux d'une passe précédente du même morceau reprend maintenant son résultat (copies) ; la moindre différence relance le calcul normalement. Pour vérifier : le journal affiche une ou deux lignes `condition encoder: same inputs as an earlier pass of this generation, result reused.` par morceau et la ligne `Generating audio` arrive plus vite après `Inferring non-cover text embeddings`. `ACESTEP_STREAM_CONDITION_CACHE=off` rétablit le comportement précédent.

**La réserve pour les activations suit la mesure (ajout du 2026-10-18).** Avec `ACESTEP_STREAM_RESIDENT=auto`, la première génération après le démarrage laisse libre `ACESTEP_STREAM_RESERVE_GB`. À la fin de chaque génération, le moteur écrit `DiT: the activations peaked at X GB for N tokens.` ; la suivante laisse libre ce besoin + un quart + 0,3 Go (au moins 0,5 Go), proportionnellement à la longueur si le morceau est plus long que ceux déjà mesurés. Le journal le dit : `DiT: X GB left free for the activations (measured need …)` et la ligne `N of 32 blocks stay on the card` doit monter par rapport à la première génération pour un morceau court. Si la carte manque quand même de mémoire, un avertissement `the measured reserve was too small` apparaît et la réserve configurée revient pour la suite. `ACESTEP_STREAM_RESERVE_AUTO=off` garde la réserve fixe.

**Le PC se fige au chargement du LM 1,7B (ajout du 2026-10-18).** Le LM était lu en float32 avant d'être converti en bfloat16 : ≈12 Go de RAM pendant quelques secondes avec le 1,7B, d'où le swap et le gel quand le DiT épinglé occupe déjà la mémoire. Il est maintenant lu directement en bfloat16 (≈4 Go). Si le gel persiste, lancer `while true; do date +%T; grep -E "MemAvailable|AnonPages|Shmem:|Unevictable|Mlocked|SwapFree" /proc/meminfo; sleep 2; done > ~/mem.log` avant de charger le LM et joindre `~/mem.log`.

**Le PC se fige quand on change de LM (ajout du 2026-10-18).** Choisir un autre LM relance l'initialisation complète du service, donc le rechargement du DiT. L'ancien DiT restait en RAM épinglée pendant le chargement du nouveau (mémoire partagée de 13,5 à 25 Go sur 31 Go : swap, gel). Il est maintenant oublié avant le rechargement (`[small_gpu_stream] previous DiT forgotten before loading the new one.`). Si la mémoire partagée (`Shmem` dans `/proc/meminfo`) monte encore au-dessus de ≈14 Go après un changement de LM, joindre un `mem.log` comme décrit plus haut.

**Les phases du LM prennent du temps à "décharger" (ajout du 2026-10-18).** Les lignes `Offloaded LLM to CPU in 2.2s` (deux fois par génération avec le mode « réflexion » du LM) étaient la recopie du LM de la carte vers la RAM. Le LM reprend maintenant ses poids RAM d'origine : la ligne doit afficher quelques centièmes de seconde, et la RAM ne fait plus d'aller-retour de 3,6 Go avec le 1,7B.

**Où part le temps après la diffusion (ajout du 2026-10-18).** Le journal contient maintenant `audio decoding steps: …` avec la durée de chaque étape du décodage audio (carte rendue, poids du VAE vers la carte, décodage, poids de retour, nettoyage). Si une étape domine (par exemple « weights back »), joindre cette ligne au rapport : elle décide s'il faut garder le VAE sur la carte ou le laisser sur le processeur. `ACESTEP_STREAM_STATS=0` supprime la ligne. Quand le texte « non-cover » est identique au prompt, le journal indique `Non-cover text identical to the prompt: its embeddings are reused.`

**Le rechargement du modèle est lent et le swap monte (ajout du 2026-10-18).** Changer de LM réinitialise tout le service. Le cache de mémoire épinglée de torch est maintenant rendu au système avant la relecture du DiT : `Shmem` retombe avant le chargement et le swap ne devrait plus dépasser quelques Go. Le pic d'`AnonPages` (≈ 20 Go) reste, car le DiT est lu en float32 avant d'être recopié en bfloat16 dans la mémoire épinglée.

**Si le flux ne peut pas démarrer** (pas de carte visible, bloc incompatible, mémoire verrouillable insuffisante), le moteur écrit `[small_gpu_stream] could not stream the DiT …` et continue en mode processeur normal.

**Non vérifié ici.** Le chemin réel sur carte (copies asynchrones, caches d'attention créés sur la carte, VAE sur la carte à l'intérieur du moteur complet) n'a été exécuté que par les scripts de mesure sur la GTX 1050, pas à l'intérieur du moteur : les tests du dépôt (`small_gpu_stream_test.py`) vérifient la logique sur le processeur (équivalence avec le DiT normal, cache d'attention sur plusieurs étapes, libération de la carte, routage du décodage).

---

<a id="s61"></a>

## 61. Petite carte, PC court en RAM (Windows et Linux) : gel, « Sticky error », réglages retenus

**Contexte (2026-10-21).** RTX 5060 8 Go, 31 à 32 Go de RAM, `HW_MODE=stream`, modèle XL, LM 0,6B, LRC automatique et pochettes IA activés. Trois mémoires se disputent la machine : le DiT épinglé du moteur (243 Mo par bloc, 32 blocs ; compté dans « partagée » de `free`, pas dans le RSS), le générateur de pochette SDXL Turbo (environ 9 Go de RAM tant qu'il est chargé) et, pendant l'alignement des paroles, l'attention du décodeur.

**Le PC gèle (Windows) ou la RAM monte à 31/31 (Linux) pendant une génération avec LRC.** Corrigé le 2026-10-21 : le décodeur rendait l'attention croisée des 32 couches x 32 têtes, en plusieurs copies (environ 31 Go). Il ne rend plus que les couches et têtes de la configuration d'alignement, et s'arrête après la dernière couche utile. Un pic bref à 32/32 qui retombe seul n'est plus un défaut : c'est le chargement de SDXL Turbo.

**La RAM redescend 3 minutes après la dernière pochette.** C'est le délai de déchargement du générateur. `ACESTEP_COVER_IDLE_S=30` dans `ACE-Step-1.5/.env` le ramène à 30 s (minimum 5 ; sans la variable : 180 s). La pochette suivante recharge le modèle en quelques secondes. Mesuré sur Windows : la mémoire redescend bien après 30 s.

**`CUDA error: out of memory`, puis `Sticky error`, et toutes les générations suivantes échouent.** Une génération a démarré pendant qu'une pochette était dessinée : les deux utilisent la carte. Après une « Sticky error », le contexte CUDA du moteur est inutilisable. Depuis le 2026-10-22 le Studio relance le moteur tout seul : la génération en cause échoue avec un message clair, puis la file attend le retour du moteur (1 à 2 minutes, 5 au plus) avant la suivante ; le journal du serveur écrit `[Pipeline] CUDA context lost: restarting the engine`, `[queue] the engine restarts after a CUDA error…` puis `[queue] the engine is back`. Une erreur CUDA ordinaire (mémoire pleine) ne relance le moteur qu'à la deuxième de suite. Le nombre de relances est borné par `PIPELINE_MAX_RESTARTS` (10). Corrigé le 2026-10-21 : la file attend la fin de la pochette en cours (5 minutes au plus) avant de lancer la génération suivante ; le journal du serveur écrit alors `[queue] the AI cover is still being made: the next generation waits for it`. La pochette, elle, attendait déjà les morceaux.

**Linux : la pochette plante après le LRC.** Le mode flux gardait environ 6 Go de blocs DiT sur la carte après l'alignement des paroles ; la carte est maintenant rendue juste après le LRC et le score.

**Windows : le fichier de pagination.** Laisser Windows le gérer (taille « gérée par le système ») et le placer sur un disque rapide (M.2 / SSD), pas sur un disque mécanique : avec le DiT épinglé, le moteur peut pousser le système à paginer, et sur un disque dur le PC paraît figé. Réglage retenu sur la machine de test : pagination système sur le M.2.

**Les premières lignes de la console du navigateur** (propriétés CSS inconnues de Firefox, bannière `Tone.js`, « Un AudioContext n'a pas pu démarrer automatiquement ») sont normales : Firefox ignore les déclarations CSS qu'il ne connaît pas, et refuse de lancer le son avant un premier clic sur la page.

**Above 4G Decoding / Re-Size BAR.** Les activer dans le BIOS peut faire annoncer plus de VRAM utilisable au démarrage (7,93 Go au lieu de 7,61 Go sur la machine de test, ce qui laisse un bloc de plus sur la carte). Sous Linux : `nvidia-smi -q | grep -A3 BAR1` ; un BAR1 de la taille de la carte (8192 Mio) indique que Re-Size BAR est actif.

---

<a id="s62"></a>

## 62. Carte de 4 à 8 Go : choisir le mode normal ou le mode flux (2026-10-22)

**Principe.** Jusqu'ici, seules les cartes de 3 Go ou moins passaient toutes seules en mode flux ; pour une carte de 6 à 8 Go il fallait écrire cinq lignes dans `ACE-Step-1.5/.env` (`HW_MODE=stream`, `ACESTEP_STREAM_COMPUTE=bfloat16`, `ACESTEP_STREAM_RESIDENT=auto`, `ACESTEP_STREAM_RESERVE_GB=1.5`, `ACESTEP_LM_CUDA_GRAPH=1`). L'installateur pose maintenant la question aux cartes NVIDIA de plus de 3 Go et de 8 Go au plus, de génération Turing ou plus récente (compute capability 7.5 ou plus : le calcul en bf16 y est natif). Le choix est écrit dans `hardware_profile.env` (`HW_MODE_PREF=normal` ou `stream`, plus les quatre réglages `HW_STREAM_*` / `HW_LM_CUDA_GRAPH` pour le flux) et les lanceurs les transmettent au moteur. Une valeur déjà définie dans l'environnement ou dans `ACE-Step-1.5/.env` l'emporte toujours : un `.env` existant continue de fonctionner tel quel.

**Changer de mode sans réinstaller.** `./run.sh --mode normal` ou `./run.sh --mode flux` (Windows : `run.bat --mode flux`). Le choix est enregistré et gardé aux lancements suivants. Une réinstallation propose le choix précédent par défaut. Sur une carte qui n'a pas le choix (3 Go ou moins, plus de 8 Go, Pascal ou plus ancienne, mode processeur), l'option est ignorée avec un message. Le mode vient du profil, pas de `ACE-Step-1.5/.env` : une ligne `HW_MODE=` laissée dans ce `.env` (par exemple d'anciens essais du mode flux) est ignorée depuis le 2026-12-07, avec un message qui demande de la retirer. Avant, elle l'emportait sans rien dire : `--mode normal` était enregistré, mais le mode flux tournait quand même.

**Mesures qui ont servi aux textes de l'installateur (RTX 5060 8 Go, modèle XL Turbo, journaux du 2026-10-22).**
- Mode normal : le moteur compresse le DiT en int8 (`DiT quantized with: int8_weight_only`) et le charge sur la carte à chaque génération (1,3 à 2,3 s), puis le décharge (environ 2,9 s). Morceau de 3 minutes : 3,1 à 6,6 s de diffusion et 4,2 à 6,0 s de chargement / déchargement. Morceau de 30 s : 0,8 à 2,1 s de diffusion et 4,2 à 7,2 s de chargement / déchargement.
- Mode flux (voir [§60](#s60)) : pas de compression (calcul en bf16), 22 blocs sur 32 restent sur la carte, DiT XL de 9,1 à 9,3 s pour 179 s de musique, environ 10 Go de RAM libre nécessaires.
- Sur un morceau long, les deux modes sont donc du même ordre de grandeur de bout en bout ; le flux évite la compression int8, le mode normal ne demande pas la RAM supplémentaire. Ces chiffres viennent de séries différentes (morceaux et réglages pas identiques) : ils donnent un ordre de grandeur, pas une comparaison à seed égal.

**À savoir en mode normal sur 8 Go.** Pendant le LRC automatique d'un morceau de 3 minutes, une carte de 8 Go peut manquer de mémoire (`torch.OutOfMemoryError … Tried to allocate 172 MiB` dans `get_lyric_timestamp`, le moteur tenait 6,5 Go) : un cas sur les six LRC du journal du 2026-10-22. Le morceau est produit ; seules les paroles synchronisées manquent. Corrigé le 2026-10-22 : l'attention croisée de l'alignement est calculée 4 têtes à la fois (`ACESTEP_ALIGN_HEAD_CHUNK`, 4 par défaut ; 1 pour le pic le plus bas) et seules les têtes lues par l'alignement sont gardées, au lieu des poids des 32 têtes d'une couche d'un coup (le `172 MiB` du message était le softmax en float32 de ces 32 têtes). Les valeurs sont celles d'avant. Si l'erreur revient sur un morceau très long, mettre `ACESTEP_ALIGN_HEAD_CHUNK=1` dans `ACE-Step-1.5/.env`. Le moteur exécute la copie du code du modèle livrée avec le point de contrôle (`models/modules/transformers_modules/<modèle>/modeling_*.py`), pas celle du dépôt : la fonction d'attention de cette copie est remplacée au lancement du LRC, sans toucher au fichier. Le journal d'erreur montre quelle copie tourne (chemin du fichier `modeling_…py` dans la trace).

---

<a id="s66"></a>

## 66. Cartes AMD et Intel : installation expérimentale (2026-12-11)

**Statut.** Expérimental, non vérifié : personne n'a pu l'essayer ici faute de matériel AMD ou Intel. Les retours (ticket « amd-intel-report ») décideront de la suite. Le lanceur du moteur reste la solution de repli : `ACE-Step-1.5/start_gradio_ui_rocm.sh` (Linux), `start_gradio_ui_rocm.bat` (Windows, AMD), `setup_xpu.bat` puis `start_gradio_ui_xpu.bat` (Windows, Intel). Il n'utilise que l'interface du moteur, pas le Studio.

**Ce que fait l'installateur.**
- Linux, option 4 (AMD) : PyTorch 2.11.0 pour ROCm 7.2, depuis l'index de PyTorch (`download.pytorch.org/whl/rocm7.2`). Une carte ou une puce AMD détectée (`/sys/class/drm/card*/device/vendor` = `0x1002`) fait suggérer l'option 4.
- Windows, option 4 (AMD) : les paquets d'AMD (`repo.radeon.com`, ROCm 7.2, PyTorch 2.9.1), les mêmes que `ACE-Step-1.5/requirements-rocm.txt`. Windows 11, pilote AMD 26.1.1 ou plus récent, Python 3.12 (celui du Studio).
- Windows, option 5 (Intel) : PyTorch 2.11.0 de l'index XPU de PyTorch (`download.pytorch.org/whl/xpu`).
- Pas de torchcodec pour AMD (il n'existe pas pour ROCm) : le moteur lit et écrit l'audio avec soundfile. Pas de Triton CUDA, de flash-attn, de NVIDIA NPP.
- Windows, AMD : pas de torchao, qui importe `torch.distributed`, absent des paquets PyTorch d'AMD pour Windows (le moteur le laisse aussi de côté). `run.bat` demande donc au moteur de ne pas compresser le modèle (`ACESTEP_QUANTIZATION=none`), sauf valeur déjà définie.
- Avant le téléchargement (plusieurs Go) : si Windows ne trouve ni carte AMD ni puce de Ryzen AI, mais seulement une puce non prise en charge (Vega des Ryzen 5000G, 680M, 780M…), ou aucun adaptateur AMD, l'installateur le dit avant de télécharger : Entrée (ou 3) passe directement à l'option 3, qui donne le même résultat sans les paquets AMD ; « o » garde AMD ; autre chose quitte. Même avertissement sous Linux sans carte AMD à mémoire dédiée. Constaté le 2026-12-11 sur un Ryzen 5 5600G : l'option 4 allait télécharger les paquets AMD pour rien.
- Suggestion de l'option : seulement pour une vraie carte (Linux : 2 Gio de mémoire dédiée ou plus, et aucune carte NVIDIA ; Windows : « Radeon RX » ou « Radeon Pro », « Arc A… » ou « Arc B… »). Une puce intégrée seule ne déclenche rien : la plupart des PC en ont une.
- Si PyTorch ne voit pas la carte après l'installation, le profil passe en mode processeur (délai de génération d'une heure) en gardant le type de carte, et l'installateur le dit.
- Le profil matériel écrit `HW_GPU_BACKEND=rocm` ou `xpu`. Les lanceurs passent au moteur les réglages de ses propres lanceurs : `MIOPEN_FIND_MODE=FAST` pour AMD (sans lui, le premier décodage audio reste bloqué plusieurs minutes), `SYCL_CACHE_PERSISTENT=1` pour Intel, `TOKENIZERS_PARALLELISM=false`. Une valeur déjà définie l'emporte.

**Réservé à NVIDIA.** Le mode flux et le choix normal / flux, flash-attn, nano-vllm (le modèle de langage tourne avec PyTorch), les statistiques de la carte dans le panneau système (nom et mémoire viennent du profil ; mémoire utilisée et charge affichent un tiret). Les pochettes IA refusent Intel ; elles devraient marcher sur AMD.

**Puces intégrées au processeur (Ryzen avec Radeon intégrée, Core Ultra).** Leur « mémoire vidéo » est prise sur la RAM ; sa taille dépend du BIOS et du pilote (sous ROCm, la documentation d'AMD indique environ la moitié de la RAM par défaut). Le profil les marque `HW_GPU_INTEGRATED=1` et ne choisit jamais le modèle XL par défaut. Reconnaissance : ce que dit PyTorch (`is_integrated_gpu` pour Intel, `is_integrated` pour AMD), sinon le nom (« AMD Radeon Graphics », « Radeon 780M », « Radeon 8060S » ; côté Intel, tout sauf une Arc dédiée comme « Arc A770 », « Arc A370M » ou « Arc B580 » ; « Arc B390 » est une puce). AMD ne prend officiellement en charge que les puces des Ryzen AI 300, 400 et Max ; les Radeon 680M / 780M plus anciennes ne sont pas dans sa liste.

**PyTorch ne voit pas la carte AMD (Linux).** L'installateur l'écrit à l'étape 8 ; le Studio tourne alors sur le processeur. À vérifier :
- le pilote `amdgpu` du noyau est chargé (`lsmod | grep amdgpu`) ;
- votre compte est dans les groupes `render` et `video` (`groups`), puis fermer la session ;
- pour une carte hors de la liste d'AMD, la variable `HSA_OVERRIDE_GFX_VERSION` (dans `ACE-Step-1.5/.env`), qui fait passer la carte pour une architecture voisine. Valeurs données par le guide du moteur pour les RX 7000 : `11.0.0` (RX 7900), `11.0.1` (RX 7800, 7700), `11.0.2` (RX 7600) ; la communauté utilise `10.3.0` pour les RX 6000. Non vérifié ici, et sans garantie : une mauvaise valeur peut donner des résultats faux.

