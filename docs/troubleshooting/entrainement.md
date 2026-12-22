# Dépannage — Entraînement LoRA et datasets

Fait partie du dépannage d'ACE-Step Studio : l'index de toutes les sections est
dans [`TROUBLESHOOTING.md`](../../TROUBLESHOOTING.md). Les numéros (§N) restent ceux
de l'ancien fichier unique, cités tels quels dans le code et le CHANGELOG.

---

<a id="s3"></a>

## 3. `CUDA out of memory` à l'entraînement LoRA (carte 8 Go)

**Symptôme.** L'entraînement échoue pour quelques mégaoctets manquants :

```
Tried to allocate 24.00 MiB. GPU 0 has a total capacity of 7.52 GiB
of which 29.81 MiB is free. This process has 7.05 GiB memory in use.
```

**Diagnostic.** Réduire le rang LoRA de 64 à 32 ne libère que ~70 Mo : ce
n'est donc pas l'adaptateur qui remplit la VRAM, mais **le DiT résident du
serveur Gradio** (~6,8 Go alloués avant même le début de l'entraînement).

**Correctif.** Arrêter le pipeline pendant l'entraînement. C'est ce que fait
la case « Libérer la VRAM » de l'onglet Entraînement (`freeVram`, activée par
défaut) via `pipelineManager.stopForTraining()`. En ligne de commande, il
suffit d'arrêter `run.sh` avant de lancer `train.py`.

Résultat : pic VRAM à 5,4 Go sur 7,5 — large marge.

**Deux pièges dans `pipeline-manager.ts`** rencontrés en implémentant ceci :

1. Le handler `on('exit')` relance automatiquement le pipeline sauf si
   `isShuttingDown`. Un arrêt volontaire pour l'entraînement doit poser son
   propre drapeau (`isStoppedForTraining`), sinon le pipeline revient en 1 s
   et reprend la VRAM.
2. `killProcess()` programme un `SIGKILL` différé de 5 s sur `this.process`.
   Si un redémarrage a eu lieu entre-temps, ce SIGKILL tue le **nouveau**
   processus. Capturer la référence dans une variable locale.

**Autres leviers mémoire** (CLI Side-Step) : `--optimizer-type adamw8bit`,
`--offload-encoder`, `--gradient-checkpointing`, `--rank 16`.

Pour entraîner avec 1 à 2 Go de VRAM (modèles 2B et XL), voir [§63](#s63) (mode petite carte).

---

<a id="s4"></a>

## 4. Le CLI d'entraînement (Side-Step)

`ACE-Step-1.5/train.py` est en réalité **Side-Step v2.0.0**
(`github.com/koda-dernet/Side-Step`), intégré au moteur. Trois sous-commandes :

- `vanilla` — reproduit l'entraînement historique, décrit comme *bugged* dans
  l'aide, conservé pour compatibilité. **C'est celui qu'utilise l'UI Gradio.**
- `fixed` — version corrigée (timesteps continus + dropout CFG). Meilleure,
  et disponible uniquement en ligne de commande.
- `estimate` — analyse de sensibilité des gradients, sans entraînement.

**Piège 1 — ordre des arguments.** `--yes` et `--plain` sont des options
**globales** : elles précèdent le sous-commande.

```bash
python train.py --yes --plain fixed --checkpoint-dir ...   # correct
python train.py fixed --yes --plain --checkpoint-dir ...   # rejeté
```

**Piège 2 — `--log-every` est indispensable.** En mode `--plain`, l'affichage
Rich est désactivé : plus de barre de progression, plus de ligne VRAM, et
**aucune ligne d'époque** si `--log-every` n'est pas fourni. Sans lui, une UI
qui parse la sortie reste figée à 0 %.

`--plain` s'active aussi automatiquement quand stdout n'est pas un TTY —
c'est-à-dire systématiquement quand le processus est lancé depuis Express.

**Format parsable** (deux lignes par époque, mêmes valeurs) :

```
Epoch 1/20, Step 1, Loss: 0.9480
[OK] Epoch 1/20 in 2.9s, Loss: 0.9480
```

**Piège 3 — tout part sur stderr.** Bannière, configuration, progression,
erreurs : seules deux lignes sortent sur stdout. Un `spawn()` doit capturer
les deux flux, avec `stdio: ['ignore', 'pipe', 'pipe']` explicite.

**Bug d'affichage connu.** Le récapitulatif final indique « Epochs 0 / N »
alors que les N steps ont bien eu lieu et que les checkpoints portent les bons
numéros. Cosmétique.

---

<a id="s5"></a>

## 5. Sauvegarde et étiquetage de dataset : Gradio obligatoire

> **Résolu (décembre 2026).** Le Studio importe, étiquette, corrige et enregistre les jeux de données par les routes JSON du
> moteur (`/v1/studio/dataset/...`), et le moteur ne construit plus sa page Gradio. Depuis le 22 décembre, Gradio n'est
> plus installé d'office : `./run.sh --gradio-only` propose de l'ajouter dans `page-packages/`. La suite décrit l'ancien fonctionnement.

**Symptôme.** Depuis l'UI React : `Erreur: 500: Not Found` à l'enregistrement
du dataset.

**Cause immédiate.** La route `/save-dataset` appelle
`POST {apiUrl}/v1/dataset/save`. Cet endpoint **n'existe pas**. L'API REST
d'ACE-Step 1.5 se limite à la génération — le log de démarrage l'énumère :

```
[Gradio] API endpoints enabled: /health, /v1/models, /release_task,
         /query_result, /create_random_sample, /format_lyrics
```

FastAPI renvoie un 404 `{"detail":"Not Found"}`, que le code transforme en 500.

**Cause de fond.** Le problème n'est pas l'URL. Les trois opérations dataset —
`save_dataset`, `preprocess_dataset`, `auto_label` — prennent toutes
`builder_state` en argument : l'objet `DatasetBuilder` vivant **dans la
session Gradio**. Le serveur Express dialogue avec Gradio via une session
distincte et ne peut pas le fournir. Aucune de ces fonctions n'expose
d'`api_name`, certaines sont même des `lambda`.

**Conséquence pratique.** Préparer un dataset se fait dans l'UI Gradio
(`./run.sh --gradio-only`, port 8001) : scan du dossier, auto-étiquetage,
sauvegarde. Le JSON sur disque contient alors `labeled: true`, et le
prétraitement puis l'entraînement fonctionnent depuis l'UI React.

**Vérifier ce qui est réellement sur le disque** (l'UI peut afficher
« Labeled 3/3 » alors que le fichier n'a rien enregistré) :

```bash
cd ACE-Step-1.5
../.venv/bin/python -c "
import json
d = json.load(open('./datasets/my_lora_dataset.json'))
for s in d.get('samples', []):
    print(s.get('filename'), '| labeled:', s.get('labeled'))
"
```

---

<a id="s7"></a>

## 7. Deux dossiers `datasets`

`install.sh` créait `datasets/` **à la racine** du Studio, alors que `run.sh`
exporte `DATASETS_DIR="$SCRIPT_DIR/ACE-Step-1.5/datasets"` et que le moteur
résout ses chemins relatifs depuis `ACE-Step-1.5/`. Résultat : deux dossiers
homonymes et des « fichier introuvable » incompréhensibles.

**Règle.** Tout ce qui concerne les datasets et les sorties LoRA vit sous
`ACE-Step-1.5/`. Corrigé dans `install.sh`.

---

<a id="s10"></a>

## 10. Qualité des LoRA — attentes réalistes

Avec **un seul échantillon**, la loss oscille sans tendance (0,53 → 0,82 →
0,57 → 0,72) : le modèle voit la même donnée à chaque époque et le bruit du
timestep tiré aléatoirement domine. Le LoRA mémorise le morceau au lieu
d'apprendre un style, et la génération sonne étrangement — c'est attendu.

Pour un adaptateur utilisable :

- **15 à 30 morceaux** cohérents (même style, instrumentation, couleur) —
  c'est de loin le facteur le plus déterminant
- **30 à 50 époques** plutôt que 100+, en comparant les checkpoints
  intermédiaires : celui de l'époque 20 est souvent meilleur que le final
- **rang 16, alpha 32** sur un petit jeu de données ; un rang élevé donne au
  modèle la capacité de mémoriser

Attention aussi à `--max-duration` (240 s par défaut) : les morceaux plus
longs sont tronqués silencieusement.

---

<a id="s30"></a>

## 30. Dataset copié d'une autre installation — chemins audio périmés

**Symptôme.** Après avoir copié `datasets/` d'une installation à une autre,
« Charger » échoue avec `500: Failed to load dataset`. Le log serveur, lui, dit :

```
gradio.exceptions.InvalidPathError: Cannot move
  /home/studio/ACE-Step-Studio-master/ACE-Step-1.5/datasets/uploads/my_lora_dataset/6. Le Cri du Retour.mp3
  to the gradio cache dir because it was not created by the application or it is not
  located in either the current working directory or your system's temp directory.
```

**Fausses pistes.** Ce n'est ni torch ni la version de CUDA. Et sur une installation
neuve, « Dataset not found » n'est pas un mauvais dossier : c'est le bon
(`ACE-Step-1.5/datasets/`), le fichier n'y existe simplement pas encore.

**Cause.** Le JSON d'un dataset enregistre des chemins audio **absolus**. Copié
ailleurs, il pointe vers l'ancienne installation. Gradio ne sert un fichier que s'il est
sous le dossier courant (`ACE-Step-1.5/`) ou le `temp` du projet : l'aperçu du premier
échantillon est refusé. Le script de prétraitement lirait les mêmes chemins.

**Correctif.** `healDatasetAudioPaths()` (`app/server/src/services/dataset-paths.ts`)
est appelée avant « Charger » et avant le prétraitement. Elle retrouve les fichiers
déplacés — même position relative sous `datasets/`, à défaut même nom sous
`uploads/<nom du dataset>/` — et corrige les chemins **dans le JSON**, en écrivant une
sauvegarde `<fichier>.bak-paths` une seule fois. Elle gère les chemins Windows
(`C:\…`) et les noms accentués ou avec apostrophe.

Garde-fous : seuls les JSON situés sous `datasets/` sont lus et écrits ; un chemin de
remplacement n'est accepté que sous ce dossier (un JSON importé ne peut pas faire
pointer l'aperçu ailleurs avec des `..`) ; un chemin sans correspondance est laissé
tel quel.

**Limite.** Elle *retrouve* des fichiers, elle n'en crée pas : les audios doivent être
présents dans la nouvelle installation.

```bash
cp -r ~/ancienne-installation/ACE-Step-1.5/datasets/uploads/<nom> \
      ~/nouvelle-installation/ACE-Step-1.5/datasets/uploads/
```

---

<a id="s32"></a>

## 32. « Appliquer les paramètres » du dataset sans effet

**Symptôme.** Le bouton ne change rien : le JSON sauvegardé ne contient ni
l'étiquette d'activation, ni la position, ni le ratio de genre. Pour un LoRA, c'est
l'étiquette (`custom_tag`) qui manque au prétraitement.

**Cause.** La route `POST /api/training/update-settings` répondait
`{ success: true }` sans rien appeler. Son commentaire disait que les réglages étaient
« appliqués à la sauvegarde via l'API REST » : cet endpoint n'existe pas, et
`/save-dataset` ne lit que `savePath` et `datasetName`, même si le client lui envoie les
quatre réglages.

Côté ACE-Step, ces réglages vivent dans le `builder_state` de la **session Gradio**. Un
seul endroit les y inscrit : `update_settings(custom_tag, tag_position,
all_instrumental, genre_ratio)`. `save_dataset(save_path, dataset_name)` n'en reçoit
aucun et écrit l'état tel quel. L'interface native d'ACE-Step branche d'ailleurs
`update_settings` sur l'événement `.change` de chaque champ : elle n'a pas de bouton
« Appliquer ».

**Correctif.** La route appelle l'endpoint Gradio `/update_settings`, dans l'ordre de la
signature Python, après validation (`services/dataset-settings.ts`) :
`tag_position` ∈ `prepend | append | replace`, `genre_ratio` borné à 0–100, booléen
strict. Une valeur invalide donne un 400 explicite plutôt qu'un ratio converti en 0.

Vérifié de bout en bout : après « Appliquer » puis « Sauvegarder », le JSON contient
`custom_tag: 'mady'`, `tag_position: 'prepend'`, `all_instrumental: False`,
`genre_ratio: 45`.

```bash
# l'endpoint existe-t-il dans la session Gradio ? (serveur lancé)
curl -s http://127.0.0.1:8001/gradio_api/info | python3 -c \
  "import sys,json; print([k for k in json.load(sys.stdin)['named_endpoints'] if 'update_settings' in k])"
# attendu : ['/update_settings', '/update_settings_1', '/update_settings_2', '/update_settings_3']
```

**Limites d'ACE-Step.** Une étiquette vide est ignorée (on ne peut pas effacer une
étiquette déjà posée), et sans dataset chargé il n'y a rien à mettre à jour : le bouton
ne signale alors aucune erreur. `/save-dataset` ignore toujours les réglages que lui
envoie le client — il faut cliquer « Appliquer » avant « Sauvegarder ».

---

<a id="s49"></a>

## 49. Prétraitement LoRA : « 500: Preprocessing failed »

**Symptôme.** Le bouton « Prétraiter en tenseurs » renvoie `Error: 500: Preprocessing failed`, sans autre précision.

**Cause (2026-10-13).** Le serveur lançait `preprocess_dataset.py` sans `--config`. Le script appelle `initialize_service()`, dont `config_path` est obligatoire : `missing 1 required positional argument: 'config_path'`. Le script n'était pas non plus lancé avec `--offload --quantization`, indispensables sur une carte de 8 Go.

**Dossier `datasets` en double.** Le serveur créait le dossier de sortie (chemin relatif `./datasets/preprocessed_tensors`) depuis la racine du Studio, alors que Python résout ce chemin depuis `ACE-Step-1.5`. Il en résultait un dossier vide `datasets/` à la racine. Les chemins relatifs sont maintenant résolus depuis `ACE-Step-1.5`. Le dossier parasite peut être supprimé.

**Correctif.** Le serveur passe `--config` (le modèle du moteur, `DEFAULT_MODEL`), `--offload` et `--quantization`. En cas d'échec, l'interface affiche la cause (message du script ou dernières lignes de stderr) et le serveur l'écrit dans sa console.

**À vérifier.** Prétraitement avec le moteur démarré (les deux modèles sont alors en mémoire sur 8 Go) : non testé au moment de l'écriture. Les tenseurs doivent correspondre au modèle sur lequel on entraîne.

---

<a id="s51"></a>

## 51. Prétraitement LoRA : « spawn UNKNOWN » (Windows)

**Symptôme (2026-10-14).** « Prétraiter en tenseurs » renvoie `Error: 500: spawn UNKNOWN` et Windows affiche une fenêtre disant qu'il ne peut pas vérifier `python.exe` pour Node.js. Le journal du serveur montre `Error: spawn UNKNOWN` (errno -4094) à `training.ts`. Le moteur, lui, tourne normalement.

**Cause.** La route lançait un **second** `python.exe` depuis Node. Windows (Smart App Control, voir [§46](installation.md#s46)) peut refuser ce lancement, et l'erreur côté Node est seulement `UNKNOWN`. Ce second processus rechargeait aussi un modèle complet, alors que le moteur occupe déjà la carte (8 Go).

**Correctif.** Le prétraitement passe désormais par le moteur déjà démarré, comme l'étiquetage (`/auto_label_all`) et la sauvegarde (`/save_dataset`) : la route recharge le dataset dans la session Gradio (`/load_existing_dataset_for_preprocess`) puis appelle `/preprocess_dataset` (nom d'API ajouté dans `training_dataset_preprocess_wiring.py`). Aucun processus supplémentaire, et le moteur gère lui-même le déport CPU. `app/server/scripts/preprocess_dataset.py` reste utilisable à la main mais n'est plus appelé.

**Non vérifié sous Windows.** Pas de barre de progression : la requête reste ouverte jusqu'à la fin (longue sur un grand dataset). L'entraînement lance, lui, son propre `python.exe` depuis Node (`training-runner.ts`) : si Windows refuse ce lancement, l'erreur sera la même (diagnostic : événements CodeIntegrity 3033/3077, [§46](installation.md#s46)).

---

<a id="s52"></a>

## 52. Prétraitement LoRA : « Expected all tensors to be on the same device »

**Symptôme (2026-10-14).** Après le passage par le moteur (§ précédent), le prétraitement affichait « ✅ Preprocessed 0/1 samples … (1 failed) ». Le journal du moteur donnait : `RuntimeError: Expected all tensors to be on the same device, but got tensors is on cuda:0, different from other tensors on cpu` dans `build_context_latents` (`preprocess_context.py`, `torch.cat`).

**Cause.** Bogue du code ACE-Step d'origine avec le déport CPU (carte de 8 Go) : `build_context_latents` créait les masques sur `device` (GPU) mais prenait `silence_latent` tel quel, resté sur le CPU quand le modèle est déchargé. Le mode LoRA est le seul concerné (le mode LoKr utilise les latents de l'échantillon, déjà sur le bon périphérique). `training_v2/preprocess.py` appelle la même fonction.

**Correctif.** `silence_latent` est ramené sur `device` avant `torch.cat`. De plus, la route Express traite « Preprocessed 0/N » comme un échec (le moteur commence son message par ✅ même quand aucun échantillon n'a réussi) et renvoie le message à l'interface.

**Non vérifié sous Windows** : la correction est de deux lignes, mais PyTorch n'était pas disponible pour l'exécuter ici. Le prochain essai dira si une autre étape échoue après celle-ci.

---

<a id="s56"></a>

## 56. « Connection errored out » après l'entraînement (Charger, aperçu, export)

**Symptôme (2026-10-14, Linux).** Après un entraînement, « Charger » un jeu de données affichait `Erreur: 500: Connection errored out.`, l'enregistrement disait « Gradio not available for live preview » et l'export échouait de la même façon, alors que le LoRA était bien dans `lora_output/final`.

**Cause.** Avec « Libérer la VRAM » (par défaut), le serveur arrête le moteur au lancement de l'entraînement : sur 8 Go, il ne tient pas à côté de l'entraînement. Le moteur n'était relancé que par le bouton « Relancer le serveur », et seulement tant que la page n'avait pas été rechargée. Tout ce qui passe par le moteur (charger, aperçu, export) échouait donc avec le message brut du client.

**Correctif.**
- Le serveur relance le moteur tout seul quand l'entraînement se termine, est arrêté ou échoue (y compris s'il n'a pas pu démarrer). L'onglet affiche « Le moteur redémarre après l'entraînement... » pendant ce temps.
- Le bouton « Relancer le serveur » se base sur l'état réel du moteur (il survit à un rechargement de la page) et n'apparaît que s'il est arrêté.
- L'export est une copie de fichiers (`final`, sinon le dernier `checkpoints/epoch_N`) : il marche même moteur arrêté. Le dossier d'export doit rester dans le dossier d'ACE-Step et ne peut pas écraser l'adaptateur entraîné.
- Un moteur injoignable donne un message clair (« The engine is not reachable… ») au lieu de « Connection errored out ».
- « Charger » avec un chemin inexistant répond « Dataset file not found: <chemin complet> » : les chemins relatifs (`./datasets/...`) se lisent depuis le dossier d'ACE-Step, identique chez tout le monde.

**Sélecteur de fichiers.** Sélectionner des fichiers audio « ne faisait parfois rien » : la liste était lue après la remise à zéro du champ, quand le navigateur l'avait déjà vidée. Elle est maintenant copiée avant. Le glisser-déposer n'était pas touché.

**À savoir.** Les fichiers importés s'accumulent dans `uploads/<nom du jeu>` et le jeu est reconstruit depuis tout ce dossier : ajouter un fichier fait passer de 2 à 3 échantillons, c'est voulu. Pour repartir de zéro, changez le nom du jeu de données ou videz ce dossier.

**Non vérifié.** La relance automatique n'a pas été exercée avec un vrai moteur ; les tests simulent l'entraînement et l'état du moteur.

---

<a id="s57"></a>

## 57. LoKr : rang et alpha ignorés, dossier absent de la liste ; LoRA entraîné sans déclencheur

**Symptômes (2026-10-15).** (1) En choisissant LoKr, les réglages de taille de l'onglet Entraînement (rang, alpha, donc aussi les préréglages 8 Go) n'avaient aucun effet : l'adaptateur s'entraînait avec les valeurs par défaut de LoKr (64 / 128). (2) Un LoKr entraîné n'apparaissait pas dans le menu des LoRA. (3) Un LoRA exporté était un dossier anonyme : rien sur son mot déclencheur ni sur le modèle de base utilisé.

**Causes.** (1) Le Studio transmettait `--rank` et `--alpha`, qui n'existent que pour LoRA ; LoKr a `--lokr-linear-dim` et `--lokr-linear-alpha`. (2) La liste ne retenait que les dossiers contenant `adapter_config.json` et `adapter_model.safetensors` ; un LoKr produit `lokr_weights.safetensors` seul (le moteur le charge sans problème). (3) Seuls les LoRA installés depuis le catalogue avaient un `lora_hub.json`, le fichier que le menu lit pour afficher le déclencheur.

**Correctif.**
- Avec LoKr, le rang et l'alpha de l'écran deviennent `--lokr-linear-dim` et `--lokr-linear-alpha`. Les autres réglages propres à LoKr (facteur, Tucker, DoRA) ne sont pas exposés : ils gardent les valeurs de train.py.
- Un dossier avec `lokr_weights.safetensors` est proposé dans le menu.
- Au lancement de l'entraînement, le Studio note le modèle de base, le type d'adaptateur, sa taille, les époques et le jeu de données dans `lora_output/training_info.json`, et lit le mot déclencheur (le tag personnalisé du jeu de données) dans le `manifest.json` du prétraitement. À l'export, ces informations sont copiées avec les poids dans un `lora_hub.json` (source `studio-training`) : le menu affiche alors le mot déclencheur (copiable), le modèle requis, l'adaptateur, le rang, les époques et le jeu de données.
- Le champ « Chemin d'exportation » peut rester vide : le dossier est nommé d'après le jeu de données et l'adaptateur (`<jeu>-lora`, `<jeu>-lokr`, puis `-2`, `-3`... sans jamais réutiliser un nom). Un export ne peut pas remplacer un LoRA installé depuis le catalogue.

**À savoir.** Les informations ne sont inscrites que si les poids exportés ont été écrits après le lancement noté : un LoRA plus ancien, ou un entraînement lancé hors du Studio, s'exporte normalement mais sans déclencheur. Pour un LoRA exporté avant ce correctif, le plus simple est de le réexporter si `final` est encore là.

**Non vérifié.** Aucun entraînement réel n'a été lancé avec LoKr : les tests contrôlent les arguments transmis et les fichiers écrits. LoKr est « expérimental » chez ACE-Step.

---

<a id="s63"></a>

## 63. Entraînement LoRA et LoKr par blocs : tenir sur 2 Go de VRAM (2026-10-31)

**Principe.** Case « Mode petite carte (poids par blocs) » de l'onglet Entraînement. En ligne de commande : `--stream-blocks --stream-prefetch` après `fixed` (les options globales `--plain --yes` se placent, elles, avant `fixed`). Les poids figés du DiT restent en RAM (épinglée) ; chaque bloc est copié sur la carte juste avant d'être calculé, dans un `torch.utils.checkpoint`, puis libéré (deux copies par pas : la passe avant, puis le recalcul de la passe arrière). Sur la carte : les matrices LoRA, les petites parties autour des blocs, un bloc et les activations. Les noms de paramètres et l'adaptateur enregistré sont ceux du mode normal. LoRA et LoKr (LoKr ajouté le 2026-11-02, voir plus bas), une seule carte. Code : `acestep/training_v2/block_stream.py` (tests `block_stream_test.py`, sur CPU : mêmes pertes et mêmes gradients qu'un entraînement normal).

**Préchargement (`--stream-prefetch`, branché sur la même case).** Un flux CUDA séparé copie les poids du bloc suivant (bloc +1 à l'aller, bloc −1 pendant le recalcul) pendant que le bloc courant calcule ; le bloc attend un événement, pas toute la carte. Coût : un bloc de VRAM de plus. Les pertes par époque sont les mêmes avec et sans (à la 3e ou 4e décimale ; l'écart restant est du bruit d'exécution, vu aussi entre deux séries sans préchargement).

**Mesures (16 morceaux, rang 16, accumulation 4 ; journaux du 2026-10-31).**

| | pic VRAM | par époque |
|---|---|---|
| RTX 5060 8 Go, Turbo 2B, normal | 5,4 GiB | 22 s |
| Turbo 2B, par blocs | 1,13 GiB | 35,6 s |
| Turbo 2B, par blocs + préchargement | 1,25 GiB | 23,7 s (10 époques : 4 min 01) |
| XL 4B, par blocs | 1,84 GiB | 89 à 92 s |
| XL 4B, par blocs + préchargement | 2,07 GiB | 58,7 à 60 s (10 époques : 10 min 21) |
| GTX 1050 2 Go, Turbo 2B, par blocs, sans préchargement | 1,16 GiB | 791 à 859 s (10 époques : 2 h 20) |

Un LoRA XL de 100 époques prend ainsi environ 2 h 28 sans préchargement (mesure du 2026-10-30) et environ 1 h 40 avec (extrapolé des 10 époques ci-dessus). XL ne tient pas sur 2 Go (1,84 GiB sans préchargement, 2,07 avec) : il demande une carte de 4 Go environ ou plus.

**GTX 1050 (Pascal) : l'attention.** Premier essai : `CUDA out of memory` à 0 pas, 382 MiB demandés alors qu'il en restait 263. Une carte de capacité de calcul inférieure à 8 n'a pas de noyau d'attention bf16 économe : PyTorch construit la table complète têtes × N × N (environ 400 Mio par couche pour 200 s de musique, plusieurs exemplaires à la passe arrière). Sur ces cartes, les requêtes sont désormais traitées par tranches (table de 48 Mio au plus, chaque tranche recalculée à la passe arrière) : mêmes résultats que l'appel normal (testé sur les valeurs et les gradients, avec masques, attention croisée et GQA). Journal : `Attention in slices of queries`. `ACESTEP_CHUNKED_ATTENTION=on|off` force le choix.

**GTX 1050 : la lenteur est du calcul, pas de la copie.** `nvidia-smi` indique 100 % d'utilisation pendant tout l'entraînement ; le préchargement n'y change donc presque rien. Micro-mesure d'un produit de matrices 4096×2048 par 2048×6144 : fp32 1,40 TFLOPS, fp16 1,60, bf16 0,85. Un calcul en fp32 serait au mieux 1,3 à 1,5 fois plus rapide (estimation) pour du code spécifique et plus de VRAM : non fait. La carte sert à valider (le LoRA entraîné dessus se charge et agit, de façon discrète après 10 époques) ; l'entraînement utile se fait sur une carte plus rapide.

**Le moteur de génération pendant l'entraînement.** « Libérer la VRAM pendant l'entraînement » (cochée par défaut) arrête le moteur, qui repart ensuite. Décochée sur une 5060 8 Go : moteur au repos (environ 0,7 Go) + entraînement XL par blocs (1,8 Go) tiennent ensemble ; mais un moteur en train de générer garde environ 5,1 GiB (une vingtaine de blocs résidents) et l'entraînement meurt en `CUDA out of memory` à 0 pas. Depuis le 2026-10-31, le serveur refuse donc (HTTP 409, `code: training_running`) la génération, le changement de modèle, « create sample » et « format » tant qu'un entraînement tourne (`app/server/src/middleware/training-busy.ts`) ; l'onglet Créer affiche la raison, traduite.

**Les tenseurs viennent du modèle qui les a prétraités.** Un LoRA est lié à l'architecture du décodeur (largeur 2048 pour les modèles 2B, 2560 pour XL) ; les tenseurs prétraités, eux, ont la même forme pour les deux (la sortie de l'encodeur de conditions fait 2048 de large dans les deux cas, le décodeur XL la projette ensuite en 2560) : un entraînement avec les tenseurs de l'autre modèle ne s'arrête donc pas sur une erreur de forme, et la largeur des tenseurs ne permet pas de les distinguer (un contrôle écrit sur cette base le 2026-10-31 refusait à tort un entraînement XL valide : il a été retiré). Depuis le 2026-11-02 le prétraitement écrit dans chaque fichier la largeur du décodeur (`model_hidden_size`) et le nom du modèle (`model_name`) dans `metadata` ; l'entraînement compare cette largeur à celle du modèle (lue dans son `config.json` avant même de charger les poids : 2048 pour les 2B, 2560 pour les XL, vérifié sur les checkpoints ; puis relue sur le modèle chargé) et s'arrête avec un message qui nomme les deux familles si elles diffèrent. On ne compare que l'architecture (2B ou XL), pas la variante : Turbo, Base et SFT partagent la même. Les tenseurs prétraités avant cette date n'ont pas cette mention : ils ne peuvent pas être contrôlés, l'entraînement démarre quand même mais écrit un avertissement `[WARN] The tensors in … carry no model mark` (le Studio le montre dans le journal). Pour obtenir le contrôle : refaire le prétraitement, ou, si on sait quel modèle a fait le dossier, le marquer à la main depuis `ACE-Step-1.5` : `python -m acestep.training_v2.dataset_check ./datasets/preprocessed_turbo --family 2b` (ou `--family xl`). Les tenseurs ne sont pas modifiés, seule la mention est ajoutée ; un fichier déjà marqué de l'autre famille est refusé sans `--force`. Pour un résultat cohérent, charger dans l'onglet Créer le modèle voulu, puis refaire le prétraitement. Le dossier de sortie par défaut (`./lora_output`) est écrasé par l'entraînement suivant : le renommer pour garder un LoRA.

**Dans le journal.** Les lignes d'échec (`[FAIL]`, mémoire pleine, messages `[Side-Step] … Error:`, traces Python) sont en rouge dans le journal d'entraînement. Le résumé final affiche `Epochs .... N / N` et la perte en moyennes d'époque (`Loss (epoch avg) premiere -> derniere`, plus `Best step loss` pour le meilleur pas isolé) ; avant le 2026-11-02 il affichait `0 / N` et les pertes du premier et du dernier pas (corrigé). **XL sans le mode petite carte.** Case décochée, le modèle XL est chargé en entier sur la carte et une 8 Go manque de mémoire pendant le chargement (`CUDA out of memory` avant le premier pas, même avec les bons tenseurs). Le message conseillait de réduire le batch ou le rang, ce qui n'y change rien ; depuis le 2026-11-02 il demande de cocher « Mode petite carte (poids par blocs) » (ou d'ajouter `--stream-blocks --stream-prefetch`) et de fermer le moteur de génération.

**LoKr par blocs (2026-11-02).** Les adaptateurs LoKr (LyCORIS) ne sont pas dans les blocs : le réseau est rattaché au décodeur (`decoder._lycoris_net`). Le mode par blocs les traite donc comme « les petites parties autour des blocs » : ils vont sur la carte avec elles, tandis que les poids figés restent en RAM et que chaque couche de base est échangée contre sa copie sur la carte le temps du bloc (LyCORIS relit le poids de la couche d'origine à chaque appel). Côté code, deux obstacles levés : le refus explicite de l'entraîneur, et le `model.to(device)` qui suivait l'injection LoKr (il aurait rempli la carte avant le début). Test sur CPU (`block_stream_test.py`, ignoré si LyCORIS manque) : mêmes pertes et mêmes gradients qu'un entraînement normal, au bit près. **Pas encore essayé sur une vraie carte** : à vérifier avec un XL, case cochée, d'abord 1 époque (mémoire de pointe affichée dans le journal, la perte doit baisser comme avec LoRA). Le LoKr enregistré (`lokr_weights.safetensors`) est celui du mode normal.

**Au passage (moteur, [§60](materiel.md#s60)).** Une première génération avec LoRA après un changement de modèle a une fois planté en `IndexError` dans `StreamPool._load` (blocs de la fenêtre absents). Cause racine non trouvée ; un garde-fou reconstruit les emplacements et écrit `[small_gpu_stream] … the slots were missing (… thread …)`. Si cette ligne apparaît, noter le fil d'exécution indiqué.
