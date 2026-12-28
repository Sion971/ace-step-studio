# Dépannage — Installation, Linux et Windows

Fait partie du dépannage d'ACE-Step Studio : l'index de toutes les sections est
dans [`TROUBLESHOOTING.md`](../../TROUBLESHOOTING.md). Les numéros (§N) restent ceux
de l'ancien fichier unique, cités tels quels dans le code et le CHANGELOG.

---

<a id="s1"></a>

## 1. `Could not load libtorchcodec` — la génération produit le son mais aucun fichier

**Symptôme.** La génération va jusqu'au bout (VAE décodé, audio normalisé),
puis échoue à l'écriture :

```
[AudioSaver] MP3 export failed without fallback: Could not load libtorchcodec
...
libtorchcodec_core6.so: undefined symbol:
  nppiNV12ToRGB_8u_ColorTwist32f_P2C3R_Ctx, version libnppicc.so.12
```

**Fausses pistes.** Le message d'erreur oriente vers FFmpeg ou vers une
incompatibilité torch/torchcodec. Les deux sont hors de cause : `install.sh`
installe un couple apparié (torch 2.10.0+cu128 / torchcodec 0.10.0+cu128), et
FFmpeg 6 du système est bien détecté. Sur les cinq tentatives de chargement
(core4 à core8), quatre échouent sur un `libavutil` absent — c'est normal, ce
sont les versions de FFmpeg non installées. **Seule compte l'erreur de la
version réellement présente**, ici core6.

**Cause réelle.** torchcodec lie `libnppicc` (NVIDIA Performance Primitives)
mais ne le déclare pas comme dépendance ; PyTorch ne l'installe pas non plus
car il ne s'en sert pas. Le chargement retombe alors sur le NPP du système —
`libnppicc.so.12.0.1.104`, soit CUDA 12.0 — trop ancien pour un build cu128.

Ironie : ce symbole sert à la conversion couleur vidéo NV12→RGB, sans aucun
usage pour de l'audio.

**Correctif.**

```bash
source .venv/bin/activate
uv pip install nvidia-npp-cu12
python -c "import torchcodec; print('OK')"
```

⚠️ Dans `install.sh`, ce paquet doit être installé dans un appel **séparé**,
sans `--index-url` : cette option *remplace* PyPI au lieu de s'y ajouter, et
`nvidia-npp-cu12` n'existe pas sur l'index PyTorch.

**Piège associé — `LD_LIBRARY_PATH`.** Le `run.sh` d'origine contenait :

```bash
export LD_LIBRARY_PATH="$SCRIPT_DIR/.venv/lib:$LD_LIBRARY_PATH"
```

Ce dossier ne contient aucun `.so` (juste `python3.12/`), mais le placer en
tête de la liste de recherche modifie l'ordre de résolution et fait passer le
NPP système devant celui de `site-packages/nvidia/`. **Supprimer cette ligne
suffisait à réparer le chargement.** Ne pas la remettre.

**Contournement si le NPP reste indisponible.** Seule l'écriture du fichier
échoue : `soundfile` (WAV/FLAC) et le binaire `ffmpeg` (MP3) remplacent
`torchaudio.save()` sans dépendance CUDA. Voir `audio_fallback.py`.
Noter que dans les torchaudio récents, `torchaudio.save()` délègue **tout** à
torchcodec — changer de format de sortie ne contourne donc rien.

---

<a id="s2"></a>

## 2. Le modèle de langue se charge malgré `ACESTEP_INIT_LLM=false`

**Cause.** Deux variables coexistent :

| variable | lue par | effet |
|---|---|---|
| `INIT_LLM` | serveur Express | construit `--init_llm` dans la ligne de commande du pipeline |
| `ACESTEP_INIT_LLM` | moteur Python | ne sert qu'en lancement direct (`--gradio-only`) |

En passant par Express, seule `INIT_LLM` compte. Le `.env` du moteur définit
`ACESTEP_INIT_LLM=auto`, sans effet ici.

**Piège d'ordre.** `run.sh` charge `ACE-Step-1.5/.env` avec `set -a`. Toute
variable exportée **avant** ce bloc est écrasée. Les options de ligne de
commande doivent être appliquées **après**.

**Vérification.** Le log de démarrage montre la ligne de commande réelle :

```
[Pipeline] Starting: ... --init_llm false --enable-api ...
```

Utiliser `./run.sh --no-lm`, qui exporte les deux variables au bon moment.

---

<a id="s9"></a>

## 9. Scripts amont à ne pas exécuter tels quels

`ACE-Step-1.5/start_gradio_ui.sh` et `start_api_server.sh` contiennent une
fonction `_ensure_legacy_nvidia_torch_compat()` qui, si elle détecte un GPU
Pascal, **réinstalle de force torch 2.5.1+cu121** par-dessus l'installation
existante. Ils font aussi `uv sync` et proposent un `git pull` automatique.

Sur une installation portée manuellement, cela peut tout casser. Neutraliser
avec `ACESTEP_SKIP_LEGACY_TORCH_FIX=true` ou ne pas les utiliser.

---

<a id="s33"></a>

## 33. Piles CUDA — 13.0 par défaut, 12.8 et 12.6

**Le menu.** `install.sh` lit le GPU (`nvidia-smi`) et **suggère** une famille ; `Entrée` l'accepte.

| Famille | Pile | PyTorch | Pilote NVIDIA | flash-attn |
|---|---|---|---|---|
| RTX 20xx et plus récentes | **CUDA 13.0** (défaut si le pilote la permet) | 2.14.1 | **580 ou plus** | roue précompilée v0.10.0 (`cu130torch2.14`), testée sur le GPU |
| id., pilote plus ancien | CUDA 12.8 | 2.11.0 | 525 ou plus ; **570 ou plus** pour une RTX 50xx | roue v0.9.4 (Blackwell), sinon compilation |
| GTX 10xx (Pascal), Volta | CUDA 12.6 | 2.11.0 | 525 ou plus | SDPA (flash-attn exige une capacité de calcul ≥ 8.0) |

**Pourquoi 13.0 pour tout Turing et plus.** CUDA 13.x couvre toutes les cartes à partir de
Turing (NVIDIA a retiré Maxwell, Pascal et Volta en 13.0 : le seuil est la capacité de calcul
7.5, donc Volta, à 7.0, est exclue aussi). CUDA 13.0 est le défaut de PyTorch (PyPI : `cuda-toolkit`
13.0.x). PyTorch 2.14 est la dernière série à publier des roues CUDA 12.x (la 2.15 est
annoncée en CUDA 13.x seulement) : Pascal et Volta restent sur la pile 12.6 tant que la 2.14
est disponible.

**Planchers de pilote** (NVIDIA, « CUDA minor version compatibility ») : CUDA 13.x → pilote
**≥ 580** ; CUDA 12.x → **≥ 525** ; toute RTX 50xx → **≥ 570** (CUDA 12.8 : ≥ 570.26). Le
595.58.03 souvent cité est le pilote *livré avec* le toolkit CUDA 13.2 Update 1, pas le minimum
requis par une roue PyTorch, qui embarque son propre runtime. L'installateur contrôle le
plancher de la pile choisie avant de télécharger quoi que ce soit.

**L'en-tête de `nvidia-smi` a changé de libellé.** Les pilotes récents (série 615) n'affichent plus
`Driver Version` / `CUDA Version` mais `KMD Version` / `CUDA UMD Version` :
`| NVIDIA-SMI 615.71.09   KMD Version: 615.71.09   CUDA UMD Version: 13.4 |`. La première
détection cherchait `CUDA Version:` et ne trouvait rien : « pilote non détecté », pile 12.8
suggérée à tort, planchers et garde Blackwell ignorés. L'installateur accepte désormais les deux
libellés ; à défaut, il **déduit** la version CUDA du numéro de pilote (`nvidia-smi
--query-gpu=driver_version`, requête stable) avec la table des pilotes minimaux de NVIDIA, et le
dit dans son résumé. Un pilote plus récent que la table est classé « au moins 13.2 ».

**Symptôme — `torch.cuda.is_available()` vaut `False`.** Le pilote est plus ancien que la pile :
PyTorch ne voit pas le GPU. Mettre à jour le pilote, ou relancer `install.sh` et choisir la
pile CUDA 12.8.

**`cu118` a disparu.** Pour `cu118`, l'index PyTorch s'arrête à **torch 2.7.1** (vérifié :
`curl -s https://download.pytorch.org/whl/cu118/torch/`). L'ancienne option « Pascal » demandait
`torch==2.11.0` en `cu118` : elle ne pouvait pas s'installer. Elle utilise désormais `cu126`.
Plus généralement, l'installateur vérifie **avant de télécharger** que l'index propose
`torch <version>` pour la pile choisie, et s'arrête avec la dernière version disponible plutôt
que par un échec cryptique du résolveur pip.

**CUDA 13.2 : au choix, à titre expérimental (Linux).** Option 3 du menu « Pile CUDA », jamais
suggérée : PyTorch 2.16.0, torchvision 0.29.2, torchaudio 2.11.1 et torchcodec 1.0.0, pris sur
PyPI (leurs roues Linux y sont celles de CUDA 13.2), et la roue `flash-attn` `cu132torch2.16`.
Vérifié le 28 décembre 2026 sans carte : l'installation se résout, les 1812 tests du moteur
passent, l'audio s'écrit et se relit en wav, flac et mp3. À mesurer sur carte : la génération, la
vitesse, l'entraînement. Pour revenir en arrière : relancer `install.sh` et choisir l'option 1
(le venv est refait, les chansons et les modèles restent).

**torchaudio 2.11.1 sur la pile 13.0 (Linux).** L'index cu130 de PyTorch s'arrête à la 2.11.0 :
l'installateur prend la 2.11.1 sur PyPI, avec `--no-deps`. Sa roue y est `+cu132`, à côté d'un
torch `+cu130` : ce mélange est permis, car depuis la 2.11.1 `torchaudio` ne compare plus que la version
majeure de CUDA. Vérifié sans carte le 28 décembre 2026 : lecture et écriture en wav, flac et mp3,
rééchantillonnage et mél identiques à l'octet à ceux de la 2.11.0, 1812 tests du moteur. Une
installation existante peut rester à la 2.11.0 ; pour passer à la 2.11.1, dans le dossier du Studio :
`.venv/bin/python -m pip install --no-deps torchaudio==2.11.1`. Pour revenir :
`.venv/bin/python -m pip install --no-deps torchaudio==2.11.0 --index-url https://download.pytorch.org/whl/cu130`.
Les autres piles, et Windows (où la 2.11.1 de PyPI est une version pour processeur), gardent la 2.11.0.

**flash-attn : test fonctionnel.** Une roue précompilée qui ne contient pas l'architecture de la
carte s'importe sans erreur, puis échoue au premier vrai appel (`no kernel image is available`).
Après installation d'une roue précompilée, l'installateur lance un vrai `flash_attn_func` sur le
GPU ; en cas d'échec, `flash-attn` est retiré et SDPA prend le relais (sans compilation de
plusieurs heures). Ce test, plus que `cuobjdump` (absent de beaucoup de machines), décide si
la roue cu130 convient à une carte Ampere ou Ada.

**Avertissement inédit en 2.14 — `register_constant()`.** Au lancement, torchao 0.17
affiche que `register_constant()` sur les enums est « déprécié et sera une erreur dans
une future version ». Sans effet aujourd'hui. Garder `torch==2.14.1` exact.

**torchao 0.18.** Il supprime `AffineQuantizedTensor` et les layouts v1 : le moteur ne reconnaissait
pas son `Int8Tensor`, et chaque génération du mode normal échouait (`Int8Tensor dispatch:
... aten.to.dtype`). Depuis la 3.0.0, il reconnaît les deux formats, et l'installateur prend la
série 0.18. Une installation existante garde sa version 0.17, qui fonctionne toujours. Pour revenir
à la 0.17 : `uv pip install --python .venv/bin/python "torchao==0.17.0"`.

**NPP (étape 5b).** Sautée sur la pile 13.0 : `nvidia-npp-cu12` n'y est pas installé. Vérifié
paquet désinstallé : `torchaudio.load()` d'un MP3 stéréo 48 kHz, puis `torchaudio.save()` en
WAV, FLAC et MP3 fonctionnent. Le [§1](#s1) reste valable pour la pile cu128, où l'échec a été
diagnostiqué ; les piles cu126 et cu128 gardent l'étape par prudence.

**Validé sur RTX 5060 8 Go** (pile 13.0) : installation neuve, génération de 4 minutes,
chargement d'un LoRA, Cover, DCW. **Non validé** : l'entraînement complet sur cette pile ; les
piles 12.8 et 12.6 (non exercées depuis le changement de menu) ; une carte Ampere ou Ada sur la
pile 13.0 (la roue `flash-attn` y est testée à l'installation, mais pas encore sur ces cartes).

---

<a id="s37"></a>

## 37. Écran de démarrage (premier lancement)

**Quand il apparaît.** Quand le moteur, lancé par le Studio, doit télécharger des modèles (premier lancement, ou modèle
supprimé), ou qu'il échoue alors qu'il en manque. Il reste jusqu'à ce que le moteur soit prêt, affiche « Prêt » environ deux
secondes, puis laisse place au Studio. Un démarrage ordinaire (modèles déjà sur le disque) ne l'affiche jamais : le voyant
de la barre latérale suffit. Il n'apparaît pas non plus si le moteur n'est pas lancé par le Studio (`MANAGE_PIPELINE`
différent de `true`).

**Ce qu'il montre.** Le matériel détecté (carte, mémoire, mode GPU ou processeur) ; chaque modèle avec sa taille et son
état (en attente, en cours, terminé, échec) ; le temps écoulé ; une alerte si l'espace disque libre ne suffit pas pour les
modèles manquants (marge de 10 %) ; et la raison de l'échec quand il y en a un.

**Pourquoi pas de barre en pourcentage.** Mesuré sur un vrai téléchargement (`huggingface_hub 0.36.2` + `hf_xet`, dossier de
337 Mo) : le fichier partiel reste à 0 octet jusqu'à la fin, et les octets rapportés par Hugging Face arrivent par rafales
(rien pendant 17 s, puis 64 Mio, puis le reste d'un coup). Une barre aurait paru figée, puis aurait sauté. L'écran donne donc
l'état de chaque modèle et les compteurs tels qu'ils arrivent, et le dit. **Le temps restant est une estimation** (« ≈ »),
calculée sur la vitesse des téléchargements déjà terminés : il n'apparaît qu'après le premier.

**Le navigateur s'ouvre dès que le serveur écoute**, au lieu d'attendre que le moteur soit prêt (sur le portable de test :
26 minutes plus tard). `NO_AUTO_BROWSER=true` le désactive, comme avant.

**« Continuer sans attendre »** écarte l'écran pour la session du navigateur. La génération de musique ne fonctionne pas tant
que le moteur n'est pas prêt.

**Sous le capot.** `GET /api/pipeline/status` renvoie `download` (phase, composants, temps, disque, matériel). Le moteur
imprime des lignes `[studio-download] {…}` sur sa sortie standard (`acestep/download_events.py`) ; le serveur les lit et les
retire de la console, où elles deviennent `[Download] <composant> : …`.

**Limites.** Les textes japonais, coréen, russe et chinois sont traduits sans relecture par un locuteur natif. Non testé sur
Windows. Les tailles de certains modèles sont annoncées ou estimées (« ≈ »). L'écran est couvert par des tests automatiques
(logique, composant dans un navigateur simulé) ; son rendu dans un vrai navigateur n'a pas été vérifié par l'auteur du code.

---

<a id="s45"></a>

## 45. Windows : un seul installateur (`install.bat`)

**Constat.** Windows avait deux installateurs : `install.bat` (pile « éprouvée » : PyTorch 2.7.1, Python 3.11) et `install-blackwell-native.bat` (variante expérimentale RTX 50xx : PyTorch 2.10.0, diffusers 0.39.0). Linux, lui, a un seul `install.sh` avec un menu et deux piles CUDA (13.0 / 12.8), des contrôles de pilote et une roue flash-attn précompilée testée sur le GPU.

**Ce qui est fait.** `install.bat` reprend la structure de `install.sh` ; `install-blackwell-native.bat` est supprimé.
- Menu : 1 = RTX 20xx et plus récentes (puis choix de la pile : CUDA 13.0 / PyTorch 2.14.1, ou CUDA 12.8 / PyTorch 2.11.0), 2 = Pascal/Volta (CUDA 12.6), 3 = CPU, 4 = AMD/Intel (redirection vers les scripts d'ACE-Step, comme avant). `nvidia-smi` suggère l'option et vérifie le plancher de pilote avant d'installer (580 pour CUDA 13.0, 525 pour CUDA 12.x, 570 pour une RTX 50xx).
- Python 3.12 (au lieu de 3.11) : la roue flash-attn est `cp312`. L'ancien `.venv` est supprimé à chaque lancement (comme sous Linux) : un environnement en 3.11 serait inutilisable. L'environnement `basic-pitch` reste en 3.11 (tensorflow n'a pas de roue pour 3.12).
- flash-attn : roue `flash_attn-2.8.3+cu130torch2.14-cp312-cp312-win_amd64.whl` (release v0.10.2 de mjun0812/flash-attention-prebuild-wheels), installée seulement sur la pile CUDA 13.0 et une carte de capacité 8.0 ou plus, puis testée par un vrai appel sur le GPU ; retirée si elle ne s'exécute pas (SDPA prend le relais). Son binaire contient les noyaux sm_80, sm_90, sm_100 et sm_120 (vérifié) : RTX 30xx, 40xx et 50xx. Aucune roue Windows vérifiée n'existe pour la pile CUDA 12.8 : SDPA.
- diffusers 0.40.0 installé avec `--no-deps` et `huggingface-hub<1.0`, comme `install.sh` (voir la section sur diffusers 0.41.0 : il échoue à l'import avec huggingface-hub 0.36.x). Depuis le 2026-12-21, les deux installateurs prennent diffusers 0.43.0 avec ses dépendances, transformers 5.24.1 et huggingface-hub 1.33.0 : plus de `--no-deps` pour diffusers (voir CHANGELOG). torchao 0.17.x, triton-windows 3.8 (PyTorch 2.14) ou 3.6 (PyTorch 2.11), selon la version de Triton qu'exige chaque PyTorch.
- Gardes avant téléchargement : l'index PyTorch propose-t-il cette version pour Windows et Python 3.12 ? Après installation : la version de torch est-elle bien `+cuXXX` (et non la roue CPU de PyPI) ?

**NON VALIDÉ sous Windows** : ce script a été écrit sans pouvoir l'exécuter (aucun Windows disponible). Contrôlé seulement par lecture et par un analyseur des pièges de cmd (parenthèses, `!`, étiquettes). Vérifié à la première exécution de l'utilisateur (2026-10-09, RTX 5060, pilote CUDA 13.2) : l'index PyTorch Windows publie torch 2.14.1+cu130, torchvision 0.29.1+cu130, torchaudio 2.11.0+cu130 et torchcodec 0.17.0+cu130 ; le menu, la détection du matériel et le contrôle de pilote ont fonctionné. Premier blocage : la section suivante. Reste à vérifier : (1) la roue flash-attn passe le test fonctionnel ; (2) `torchcodec` 0.17 se charge sous Windows (l'ancienne pile torch 2.10/cu130 cassait l'export MP3 : voir le message de l'installateur, FLAC/WAV en repli) ; (3) `triton-windows` 3.8 compile (`torch.compile`). Pas portés sous Windows : l'environnement Demucs (pas de script `.bat`) et `hardware_profile.env` (que `run.bat` ne lit pas).

---

<a id="s46"></a>

## 46. Windows : « Une stratégie de contrôle d'application a bloqué ce fichier »

**Constat** (première exécution du nouvel `install.bat`, Windows, Python 3.12.14 téléchargé par `uv`). L'installation de PyTorch réussit, puis `import torch` échoue :
`ImportError: DLL load failed while importing _overlapped: Une stratégie de contrôle d'application a bloqué ce fichier.`
L'installateur affichait alors, à tort, « PyTorch installé est la version CPU » : le contrôle confondait un échec d'import avec une roue CPU. Corrigé : il teste d'abord l'import, puis la version.

**Cause (probable, non prouvée).** Ce n'est pas PyTorch : `_overlapped.pyd` est un module de Python lui-même (importé par `asyncio`). Windows refuse de le charger, et ce refus touche tout script qui utilise `asyncio` (Gradio, uvicorn : le moteur ne démarrerait pas non plus). Les Python téléchargés par `uv` (python-build-standalone) ne sont pas signés ; le Python de python.org, lui, est signé par la Python Software Foundation. Mécanismes qui produisent ce message : Smart App Control (Windows 11), WDAC, AppLocker.

**Diagnostic.** (1) Windows Sécurité > Contrôle des applications et du navigateur > Smart App Control : s'il est « Activé », c'est la piste n°1. (2) Observateur d'événements > Journaux des applications et des services > Microsoft > Windows > CodeIntegrity > Opérationnel : l'événement 3077 (ou 3076) nomme le fichier bloqué et la stratégie. (3) Test isolé : `.venv\Scripts\python.exe -c "import asyncio"`.

**Ce que fait l'installateur maintenant.** Juste après la création de l'environnement, avant de télécharger quoi que ce soit, il importe `asyncio`, `ssl`, `sqlite3` et `ctypes`. En cas d'échec, il retente avec un Python 3.12 déjà installé sur la machine (`uv venv --python-preference only-system`) ; sinon il s'arrête avec la marche à suivre.

**Marche à suivre.** Installer Python 3.12 depuis python.org (binaires signés), puis relancer `install.bat` : `uv` le préférera s'il le trouve dans le PATH ou via le lanceur `py`. Désactiver Smart App Control règle aussi le problème. Jusqu'au printemps 2026, Windows ne permettait pas de le réactiver ensuite sans réinitialiser la machine ; depuis la mise à jour d'avril 2026 de Windows 11, il se réactive depuis Sécurité Windows (une mise à jour d'octobre 2026 a brièvement ramené l'ancien comportement, corrigé à partir du 28 octobre 2026). À ne faire qu'en connaissance de cause.

**Résultat du premier test complet (Windows 11, RTX 5060).** Le blocage a disparu après l'installation de Python 3.12.10 depuis python.org, alors que `uv` utilisait toujours son propre CPython 3.12.14 : la cause exacte reste donc inconnue (l'hypothèse « Python non signé » seule ne l'explique pas). L'installation complète a ensuite réussi : test fonctionnel de flash-attn réussi sur la carte, triton-windows 3.8.0 installé ; `torchcodec` s'importait, mais l'encodage MP3 échouait ensuite ([§47](#s47)). Deux défauts mineurs relevés puis corrigés : le contrôle de `Python.h` cherchait au mauvais endroit (téléchargement 404 inutile) et `patch-pytorch-wavelets.py` ne pouvait pas corriger l'erreur `pkg_resources`.

**Retour du blocage (2026-10-12).** Sur le même PC, l'installation a de nouveau échoué : `ImportError: DLL load failed while importing _C: Une stratégie de contrôle d'application a bloqué ce fichier`, cette fois sur `torch._C`, juste après la création d'un environnement neuf (les trois installations précédentes avaient réussi, avec le même Python de `uv`). Le blocage est donc **intermittent** : il a déjà touché `torchaudio` au premier lancement du moteur, puis passé à l'essai suivant, une minute plus tard. Hypothèse (non prouvée) : Windows évalue les fichiers récemment écrits et en refuse d'abord le chargement. Mesure prise : `install.bat` réessaie l'import de `torch` et `torchaudio` jusqu'à 6 fois, à 20 secondes d'intervalle, avant de s'arrêter. En attendant, relancer simplement la commande ou `install.bat` suffit souvent.

**Pour identifier la cause**, dans PowerShell :
```
Get-WinEvent -LogName "Microsoft-Windows-CodeIntegrity/Operational" -MaxEvents 30 | Where-Object { $_.Id -in 3076,3077,3033,3034 } | Format-List TimeCreated,Id,Message
(Get-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy).VerifiedAndReputablePolicyState
```
Le premier affiche les fichiers refusés et la stratégie en cause. Le second donne l'état de Smart App Control : 0 = désactivé, 1 = activé, 2 = en évaluation.

**Cause établie (2026-10-12).** `(Get-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy).VerifiedAndReputablePolicyState` renvoie **1** : Smart App Control est **activé**. Le journal CodeIntegrity (événements 3033 et 3077) montre les refus : `DLLs\_decimal.pyd` du Python de `uv` (quatre refus entre 15:23 et 15:25), puis `torchcodec\libavif.dll` (15:25:11), avec « did not meet the Enterprise signing level requirements or violated code integrity policy » (stratégie {0283ac0f-fff1-49ae-ada1-8a933130cad6}). Ces fichiers ne sont pas corrompus : Windows refuse de charger des binaires non signés qu'il ne connaît pas. Smart App Control s'appuie sur un service de réputation en ligne ; l'intermittence observée (refus, puis accepté quelques instants plus tard) est compatible avec cette évaluation, mais ce mécanisme précis n'est pas prouvé.

**Ce que fait l'installateur** : il réessaie l'import de `torch` et `torchaudio` (6 fois) et l'encodage MP3 de `torchcodec` (4 fois), à 20 secondes d'intervalle. Un blocage durable resterait possible. **Solutions de fond** : attendre (voir le paragraphe « Corrections » ci-dessous) ; ou désactiver Smart App Control (Sécurité Windows > Contrôle des applications et du navigateur). Il n'offre pas d'exclusion par dossier. Il se réactive sans réinitialiser le système depuis la mise à jour d'avril 2026 de Windows 11 (voir plus haut). À ne faire qu'en connaissance de cause.

**basic-pitch et numpy 2.** Sur une installation neuve, `uv` a résolu basic-pitch vers tensorflow 2.14 avec numpy 2.4 (`A module that was compiled using NumPy 1.x cannot be run in NumPy 2`) ; Linux, qui utilise pip, n'est pas concerné. `install.bat` impose maintenant `numpy<2` (le résolveur retient alors tensorflow 2.15, vérifié) et recrée un environnement `.venv-basicpitch` existant s'il n'importe pas `basic_pitch`.

**Limites.** Le contournement automatique (Python du système) n'a pas été exécuté sous Windows. Le même blocage pourrait toucher d'autres fichiers non signés (Node.js, FFmpeg, les wheels de flash-attn ou de triton-windows) : on ne le saura qu'en allant plus loin.

**Corrections et résultats (2026-10-12, soir).** (1) Un Python signé (python.org) ne règle pas le problème : il ne signe que son propre interpréteur et ses DLL, pas les fichiers `.pyd` et `.dll` des paquets (`regex`, `numba`, `torchcodec`…), qui restent non signés. La phrase précédente à ce sujet était erronée. (2) Compiler soi-même n'aide pas non plus : un binaire compilé localement est non signé et sans réputation. (3) L'hypothèse « seules les versions très récentes sont refusées » n'a **pas pu être vérifiée** : le test était faussé par le temps. `regex 2026.9.29`, refusé en boucle à 19:34, s'importait à 20:05, mais `regex 2024.11.6` aussi, et rien ne dit qu'il aurait passé à 19:34. Seul fait établi : le refus était temporaire. (4) Constat : sur ce PC, **tous les refus se sont levés d'eux-mêmes** (entre quelques minutes et une demi-heure), y compris `ffmpeg\avdevice-62.dll` (refusé à 20:14 et 20:16, accepté avant 20:40). Le moteur, le MP3, le rendu vidéo, la normalisation, la séparation de stems et la conversion MIDI ont ensuite fonctionné de bout en bout. Le mécanisme exact reste une hypothèse (évaluation de réputation en ligne).

**Ce que fait maintenant l'installation.** À la fin d'`install.bat`, un contrôle charge les modules sensibles de chaque environnement (`check-imports.py`) et lance `ffmpeg.exe -version`, et réessaie toutes les 30 secondes (12 essais par défaut ; `set SAC_MAX=20` avant `install.bat` pour attendre plus longtemps). Si des fichiers restent refusés, l'installation se termine « avec des avertissements » en nommant les fichiers et crée `sac_pending.txt` ; `run.bat` attend alors (20 minutes au plus, un essai toutes les 20 secondes) que Windows les accepte avant de démarrer le moteur. **Ne pas relancer `install.bat` pour cela** : il recrée `.venv` à chaque exécution (« reset propre ») et fait repartir l'attente de zéro. Depuis le 2026-12-27, `run.bat` ne relance plus le moteur 40 fois de suite (voir « DLL refusée au démarrage » plus bas).

**Installation neuve (2026-10-12, 22:10).** Sur un `.venv` tout juste recréé, `numba._devicearray` est resté refusé pendant les 12 essais du contrôle final (22:10 à 22:18, soit 8 minutes), alors que `torch`, `regex`, `transformers` et le reste se chargeaient aussitôt, de même que les environnements `.venv-basicpitch` et `.venv-demucs` déjà en place. Au lancement de `run.bat` à 22:40, tout se chargeait : le refus a donc duré entre 8 et 30 minutes. `numba 0.68.0` a déjà été refusé à deux reprises sur ce PC (`_typeconv` dans `.venv-basicpitch`, `_devicearray` dans `.venv`). La durée d'attente n'est pas prévisible ; c'est pourquoi `run.bat` attend de lui-même plutôt que l'installateur.

**`ffprobe.exe` bloqué seul (2026-10-20).** Sur une installation neuve, `ffmpeg.exe` pouvait démarrer alors que `ffprobe.exe` était encore refusé : le serveur affichait `Failed to get audio duration: Command failed: ffprobe ...` (code de sortie 3236495362, soit `0xC0E90002`) à chaque morceau, et la durée restait à 0. Le contrôle final de `install.bat` ne testait que `ffmpeg.exe`. Il teste maintenant aussi `ffprobe.exe` (et `run.bat` l'attend avec les autres fichiers). Si ffprobe reste refusé, le serveur lit la durée avec le Python du moteur (soundfile), sans ffprobe. Le code de sortie `0xC0E90002` n'a pas été identifié avec certitude ; le lien avec Smart App Control reste une hypothèse, appuyée par le fait que le fichier finit par être accepté. **Mise à jour (2026-12-13).** ffprobe n'est plus attendu. Le 2026-12-13, sur le PC Windows de l'utilisateur, il a été refusé pendant les 12 essais du contrôle final (6 minutes), puis `run.bat` aurait attendu jusqu'à 20 minutes de plus, alors qu'il était déjà refusé au lancement précédent et que le serveur lit la durée avec Python. `install.bat` le signale maintenant sans l'attendre, et `run.bat` ne l'attend plus.

**Constat sur une 2ᵉ machine (2026-10-20, Windows 11, RTX 5060).** Le journal `Microsoft-Windows-CodeIntegrity/Operational` (`Get-WinEvent -LogName "Microsoft-Windows-CodeIntegrity/Operational" -MaxEvents 5`) dit : `Code Integrity determined that a process (…\ffmpeg\ffmpeg.exe) attempted to load …\ffmpeg\avcodec-62.dll that did not meet the Enterprise signing level requirements or violated code integrity policy (Policy ID:{0283ac0f-fff1-49ae-ada1-8a933130cad6})`. `ffmpeg.exe` et `ffprobe.exe` sortent alors tous deux avec le code `-1058471934` (3236495362 non signé) et n'affichent rien, alors que le contrôle de `install.bat` avait vu `ffmpeg.exe` démarrer environ une heure plus tôt : Windows a réévalué la DLL (118 Mo, non signée) et l'a refusée depuis. L'identifiant de stratégie est, à ma connaissance, celui de Smart App Control (non vérifié). **Décision de l'utilisateur : on laisse ainsi** (Smart App Control reste actif, FFmpeg reste inutilisable sur cette machine). Effets observés : la génération, les LoRA, les pochettes et l'enregistrement des MP3 par le moteur (soundfile) fonctionnent ; la durée des morceaux est lue par Python. Non inventorié : ce qui, dans le Studio, appelle FFmpeg (rendu vidéo, normalisation, certains exports) et ce que l'interface affiche dans ce cas.

**Studio, export FLAC / MP3 et tempo (2026-10-25).** Premier cas rencontré avec l'onglet Studio : l'export vers la bibliothèque convertit le mix avec `ffmpeg.exe`, et Windows refusait `avcodec-62.dll` (fenêtre « Sécurité Windows : une partie de cette application a été bloquée »). Désormais, si ffmpeg ne peut pas convertir, le serveur encode le FLAC ou le MP3 avec le Python du moteur (soundfile, libsndfile), sans ffmpeg, et écrit `[audio] ffmpeg could not convert (...)` dans le terminal. Le WAV n'a pas besoin de conversion. **Autres fonctions (2026-10-25, même jour).** Le même repli existe maintenant pour tout ce qui passait par ffmpeg, sauf le rendu vidéo : le mixage d'une piste générée avec la source (`track-mix`), « Caler sur le tempo du projet » (étirement), la normalisation de loudness et le mastering. Ils essaient ffmpeg d'abord ; si ffmpeg échoue, `app/server/audio-tools/audio_fallback.py` fait le travail avec le Python du moteur (numpy, scipy, soundfile) et le terminal écrit `ffmpeg failed (...); using the engine's Python instead`. Mesuré sous Linux contre ffmpeg : la loudness intégrée (BS.1770) diffère de 0,03 LU, la crête vraie de 0,01 dB, la loudness obtenue après normalisation de 0,03 LU ; l'étirement garde la hauteur et la durée. **Différences** : l'étirement est un vocodeur de phase (un peu plus « flou » sur les attaques que `atempo`) ; dans le mastering, la chaleur, la tonalité, la compression et la largeur suivent les mêmes réglages mais pas les mêmes filtres que ffmpeg, et l'exciter d'harmoniques est une approximation ; le mixage retarde moins le son (l'alimiter de ffmpeg décale de 5 ms). **Reste dépendant de ffmpeg** : le rendu vidéo (encodage H.264 / NVENC des images). Rien de ceci n'a été essayé sous Windows.

---

**flash-attn bloqué (2026-12-06).** Sur une installation neuve (RTX 5060, Smart App Control actif), la roue flash-attn s'installait, puis son test échouait : `ImportError: DLL load failed while importing flash_attn_2_cuda: Une stratégie de contrôle d'application a bloqué ce fichier.` L'installateur affichait « la roue flash-attn ne s'execute pas sur ce GPU (architecture absente ?) », ce qui était faux : la carte (capacité 12.0) est couverte par la roue, c'est Windows qui refuse sa DLL non signée. Maintenant : (1) si Smart App Control est actif (`VerifiedAndReputablePolicyState` = 1), `install.bat` ne télécharge pas flash-attn et dit pourquoi, dès le menu des piles CUDA (vérifié sur une installation neuve le 2026-12-06 : « flash-attn ignore : Smart App Control… », puis génération, cover, LoRA, rendu vidéo, Demucs et basic-pitch sans erreur) ; (2) sinon, `check-flash-attn.py` fait le test sur la carte et distingue un refus de Windows (code 3, message dédié) d'une architecture absente (code 1), en affichant la raison sur une ligne. Sans flash-attn, SDPA et l'attention en bandes du mode flux prennent le relais : tout fonctionne, seule cette accélération manque.

**DLL refusée au démarrage (2026-12-27).** Quand le moteur s'arrête avant d'être prêt, le serveur lance `find-blocked-dll.py` avec le Python du moteur. Si Windows refuse un fichier natif de torch ou d'un autre module du moteur, il affiche le chemin du fichier et la marche à suivre, dans le terminal et dans la page du Studio, puis laisse le moteur arrêté : le relancer 40 fois ne servait qu'à remplir la fenêtre. Pour toute autre panne, les relances habituelles continuent (10 au plus). L'erreur de torch nomme la DLL qu'il chargeait « or one of its dependencies » : le script essaie donc chaque fichier du dossier seul, pour nommer celui que Windows refuse vraiment.

<a id="s47"></a>

## 47. Windows : l'export MP3 échoue (« Could not load libtorchcodec »)

**Constat** (Windows 11, RTX 5060, 2026-10-09). Une génération en MP3 échoue : `Failed to create AudioEncoder: Could not load libtorchcodec`, avec `Could not find module '...torchcodec\libtorchcodec_core{4..9}.dll' (or one of its dependencies)`. Le FLAC fonctionne.

**Cause (établie par le journal et la lecture du code).** `torchaudio` 2.9 et suivants n'a plus de moteurs d'écriture propres : `torchaudio.save` passe par `torchcodec`, quel que soit le format demandé (le paramètre `backend='soundfile'` du moteur est ignoré). `torchcodec` a besoin des **DLL d'FFmpeg** (`avcodec-*.dll`…). L'installateur téléchargeait la version *statique* de BtbN (un `ffmpeg.exe` seul, sans DLL), qui suffit pour le rendu vidéo mais pas pour `torchcodec`. Le FLAC et le WAV n'échouent pas visiblement parce que le moteur retombe sur `soundfile` après l'erreur ; le MP3, lui, est « sans repli ».

**Pourquoi l'installateur ne l'a pas vu.** Son contrôle faisait seulement `import torchcodec`, qui réussit sans les DLL d'FFmpeg (elles ne sont chargées qu'à la première utilisation). La ligne « torchcodec se charge correctement » de la section 45 était donc trop optimiste.

**Correctif.** `install.bat` installe la version *partagée* de BtbN (branche 8.1, repli sur la version de développement), copie `ffmpeg.exe`, `ffprobe.exe` **et les DLL** dans `ffmpeg\`, dossier que `run.bat` place dans le `PATH` ; `torchcodec` y cherche les DLL (`shutil.which("ffmpeg")`). Le contrôle de fin d'installation encode maintenant une seconde en MP3.

**Premier essai raté (2026-10-09).** Le téléchargement de la version partagée a réussi, mais `ffmpeg\` ne contenait toujours que les deux anciens `.exe` : la copie (`Get-ChildItem … -Include *.exe,*.dll | Copy-Item`) n'avait rien copié, sans message, et l'installateur affichait quand même « OK ». La même copie faite à la main (`Copy-Item downloads\ffmpeg-extract\*\bin\* ffmpeg -Force`) a fonctionné. Corrigé : `install.bat` utilise cette forme et vérifie que `avcodec-*.dll` est présent. La cause exacte de l'échec de l'ancienne forme n'est pas établie.

**Copie manuelle** (si l'installateur signale que les DLL manquent), dans PowerShell, depuis le dossier du projet :
```
Expand-Archive -Path downloads\ffmpeg-shared.zip -DestinationPath downloads\ffmpeg-extract -Force
Copy-Item downloads\ffmpeg-extract\*\bin\* ffmpeg -Force
```

**Mise à jour d'une installation existante.** Relancer `install.bat` : une installation statique (sans `avcodec-*.dll`) est détectée et remplacée. Ou, à la main : télécharger `ffmpeg-n8.1-latest-win64-gpl-shared-8.1.zip` sur https://github.com/BtbN/FFmpeg-Builds/releases/tag/latest et copier le contenu de `bin\` dans `ffmpeg\`.

**Non vérifié sous Windows au moment de l'écriture** : le correctif a été contrôlé par lecture et par l'analyseur de pièges de cmd, pas exécuté. Le résultat attendu : le contrôle affiche « OK - torchcodec encode le MP3 » et une génération en MP3 aboutit.

**Export MP3 par soundfile (2026-10-12).** Sur le PC avec Smart App Control, la génération MP3 échouait avec `returned non-zero exit status 3236495362` : c'est `0xC0E90002`, le code de sortie de `ffmpeg.exe` lorsque Windows lui refuse une DLL (événement CodeIntegrity : `ffmpeg\avdevice-62.dll`, 20:14 et 20:16). Le moteur encode donc maintenant le MP3 **directement avec libsndfile** via `soundfile` (déjà utilisé pour le FLAC, donc déjà chargé), sans `ffmpeg.exe` ni torchcodec. `ffmpeg` reste le secours si `soundfile` ne sait pas écrire de MP3. Les débits 128k, 192k, 256k et 320k sont conservés (mode débit constant, niveau de compression correspondant mesuré avec libsndfile 1.2.2).

---

<a id="s48"></a>

## 48. Windows : « Demucs environment not found » (séparation de stems) et conversion MIDI

**Symptôme (2026-10-12).** Sur Windows, la séparation de stems affiche une erreur « environnement introuvable ».

**Cause.** Deux défauts, tous deux propres à Windows. (1) `install.bat` ne créait pas d'environnement Demucs (l'étape existait seulement dans `install.sh`). (2) Le serveur cherche les Python isolés dans `app/server/basic-pitch-venv/bin/python3` et `app/server/demucs-venv/bin/python3`, des chemins Linux ; l'environnement basic-pitch de Windows (`.venv-basicpitch\Scripts\python.exe`, à la racine) n'était donc jamais utilisé non plus : la conversion MIDI était concernée de la même façon.

**Correctif.** `install.bat` crée maintenant `.venv-demucs` (étape 14/14 : Python 3.11, `torch==2.14.1`, `demucs==4.1.0`, `numpy==2.4.6`, mêmes versions que Linux, puis pré-téléchargement du modèle `htdemucs_6s`) et réessaie l'import de Demucs en cas de refus de Smart App Control (section 46). `run.bat` définit `BASIC_PITCH_PYTHON_PATH` et `DEMUCS_PYTHON_PATH`, que le serveur lit déjà. `torchaudio` n'est pas installé dans cet environnement : `demucs.api` ne l'utilise pas (seuls ses modules d'entraînement l'importent) et il écrit lui-même les fichiers WAV. Sous Windows, le `torch` de PyPI est la version CPU, ce qui correspond au choix Linux (séparation sur CPU).

**Mise à jour.** Relancer `install.bat` (les environnements déjà en place ne sont pas refaits), puis `run.bat`.

**Non vérifié sous Windows au moment de l'écriture** : résolution des paquets contrôlée à distance pour Windows et Python 3.11 (30 paquets, tous en roues binaires), mais ni la séparation ni la conversion MIDI n'ont encore été essayées de bout en bout sur ce système.

---

<a id="s55"></a>

## 55. L'interface n'est pas mise à jour après un `git pull` (Windows)

**Symptôme (2026-10-14).** Après un `git pull` sous Windows, l'onglet Entraînement n'affichait ni le sélecteur de préréglages ni les nouvelles options : c'était l'ancienne interface.

**Cause.** `run.bat` ne compilait l'interface (`vite build`) que si le dossier `app\dist` n'existait pas. `run.sh` compare déjà les sources à la dernière compilation ; `run.bat` n'avait pas cette règle.

**Correctif.** `run.bat` note la version du dépôt (`git rev-parse HEAD`) dans `app\dist\.build-commit` et recompile quand elle diffère de celle du dépôt, ou quand `app\dist` manque. La compilation se fait dans `app\dist.tmp` : si elle échoue, l'ancienne interface reste servie. `install.bat` écrit le même fichier après sa compilation. Sans `git` dans le `PATH`, seule l'absence de `app\dist` déclenche la compilation.

**Limites.** Seule la version commitée compte : des fichiers modifiés à la main sans commit ne déclenchent rien (supprimer `app\dist` force la recompilation). La première exécution après cette mise à jour recompile une fois, faute de fichier `.build-commit`. Si l'ancienne interface s'affiche encore, faites Ctrl+F5 dans le navigateur.

**Non testé sous Windows.** Ce fichier batch n'a été relu que par un contrôle de syntaxe automatique sous Linux.

---

<a id="s64"></a>

## 64. Windows : `[Server] Pipeline start error: spawn UNKNOWN` (Smart App Control, 2026-11-07)

**Symptôme.** Au lancement de `run.bat`, le serveur démarre mais le moteur non : `[Server] Pipeline start error: spawn UNKNOWN`, et l'interface n'a jamais de moteur à qui parler.

**Cause.** Smart App Control (la politique d'intégrité du code de Windows 11, identifiant `{0283ac0f-fff1-49ae-ada1-8a933130cad6}`) refuse de charger des binaires non signés ou sans réputation. Le journal de l'Observateur d'événements (`Applications et services > Microsoft > Windows > CodeIntegrity > Operational`) liste chaque blocage : le `python.exe` du `.venv`, `torch\lib\shm.dll`, les `.pyd` de numba, les DLL de `ffmpeg\`, `llvmlite.dll` et `lameenc` des environnements Demucs et Basic Pitch. Node ne reçoit alors qu'une erreur système générique, d'où `UNKNOWN`.

**État.** `(Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy").VerifiedAndReputablePolicyState` : 1 = appliqué, 2 = évaluation (rien n'est encore bloqué), 0 = désactivé. Sur la machine du test il valait 1.

**Correctif qui garde Smart App Control actif.** PowerShell ouvert en administrateur :

```powershell
Add-MpPreference -ExclusionPath "C:\Users\<nom>\ace-step-studio"
```

puis relancer `run.bat`. Essayé le 2026-11-07 sur Windows 11 (RTX 5060) : le studio démarre, et il démarre encore après un redémarrage de Windows. C'est surprenant sur le papier (une exclusion de l'antivirus n'est pas censée toucher une politique d'intégrité du code) : le résultat est observé sur une seule machine et n'est pas expliqué. Pas vérifié : les outils qui lancent un Python hors du dossier exclu (`%APPDATA%\uv\python`, `Python311` sous `AppData\Local`) ; si l'un d'eux échoue, ajouter ces dossiers de la même façon.

**Autre solution.** Désactiver Smart App Control (Sécurité Windows > Contrôle des applications et du navigateur). En dernier recours : il se réactive sans réinitialiser Windows depuis la mise à jour d'avril 2026 ([§46](#s46)).

**Dans le code.** `app/server/src/services/windows-block-hint.ts` : sur Windows, quand le démarrage du moteur échoue avec `UNKNOWN`, le serveur écrit ce diagnostic et la commande d'exclusion avec le chemin du dossier (test : `windows-block-hint.test.ts`).

<a id="s65"></a>

## 65. Moteur : chaque requête échoue avec `get_logger() takes 1 positional argument` (opentelemetry-api 1.46, 2026-12-04)

**Symptôme.** Sur une installation faite le 2026-12-04 ou après, le moteur démarre mais chacune de ses requêtes HTTP échoue. Son journal montre, depuis `fastapi/telemetry/_asgi.py` :

```
TypeError: get_logger() takes 1 positional argument but 3 positional arguments (and 1 keyword-only argument) were given
```

**Cause.** FastAPI 0.165 dépend de `opentelemetry-api>=1.44.0` et appelle `opentelemetry._logs.get_logger(nom, version, fournisseur, schema_url=...)` avec des arguments positionnels. `opentelemetry-api` 1.46.0, publié le 2026-12-04, n'accepte plus que le nom en positionnel. L'installateur ne bornait pas ces deux paquets : une installation neuve prenait les deux dernières versions, incompatibles entre elles. Vu d'abord dans le CI (run #38, 54 tests HTTP du moteur en échec), reproduit en local avec fastapi 0.165.1 et opentelemetry-api 1.46.0.

**Correctif.** `install.sh`, `install.bat` et le CI installent `"opentelemetry-api<1.46"`. Avec 1.45.3, les 1663 tests du moteur passent. Pour une installation déjà faite, depuis le dossier du studio :

```bash
uv pip install --python .venv/bin/python "opentelemetry-api<1.46"
```

Sous Windows : `uv pip install --python .venv\Scripts\python.exe "opentelemetry-api<1.46"`, puis relancer le studio.

**À revoir.** La borne pourra être retirée quand une version de FastAPI passera ces arguments par nom.

<a id="s67"></a>
## 67. basic-pitch sans TensorFlow, dans l'environnement de Demucs (Python 3.12, 2026-12-13)

**Avant.** basic-pitch avait son propre environnement (`app/server/basic-pitch-venv`, `.venv-basicpitch` sous Windows), en Python 3.11, avec le PPA deadsnakes sous apt. Même avec l'extra `[onnx]`, `basic-pitch==0.4.0` déclare `tensorflow<2.15.1`, qui n'existe pas pour Python 3.12. Demucs était aussi en Python 3.11.

**Constat.** Le code de basic-pitch n'importe TensorFlow que s'il est présent. Sans lui, il fait tourner le même modèle (`saved_models/icassp_2022/nmp.onnx`) avec ONNX Runtime. Installé avec `--no-deps` sur Python 3.12, avec ce qu'il importe vraiment, il a trouvé les 8 notes exactes d'une gamme de do majeur en 1,2 s, à côté des versions de Demucs (numpy 2.4.6). Avec TensorFlow installé, il choisissait TensorFlow ; c'est le même modèle, avec les mêmes réglages. Comparaison sur un vrai stem, avant et après : à faire sur la machine de l'utilisateur.

**Correctif.** Un seul environnement pour les deux outils (`app/server/demucs-venv`, `.venv-demucs`), en Python 3.12 créé par `uv`. La liste des paquets est commune aux deux installateurs : `app/server/audio-tools-requirements.txt` ; basic-pitch lui-même s'installe avec `--no-deps`. Les installateurs passent de 14 à 13 étapes.
- Un environnement existant n'est gardé que si `demucs.api` et `basic_pitch.inference` s'importent tous les deux : un ancien environnement Demucs en 3.11 est refait.
- L'ancien environnement basic-pitch est supprimé une fois que le nouveau convertit.
- Après un simple `git pull`, le serveur utilise encore l'ancien environnement basic-pitch tant qu'il existe (`app/server/src/config/basicPitchPython.ts`, `run.bat`) : la conversion MIDI continue de marcher jusqu'à la réinstallation. `BASIC_PITCH_PYTHON_PATH` reste prioritaire.
- Contrôle Smart App Control (Windows) : tant que `.venv-basicpitch` existe, `.venv-demucs` n'est contrôlé que pour Demucs (groupe `demucs` de `check-imports.py`), car il peut être l'ancien, sans basic-pitch ; sinon `run.bat` attendrait 20 minutes à chaque lancement. Une fois l'ancien supprimé, le groupe `audiotools` contrôle Demucs, basic-pitch et leurs fichiers natifs (onnxruntime, numba, soundfile, soxr).

**Mise à jour (2026-12-13, plus tard).** Cet environnement a été supprimé : Demucs et basic-pitch sont maintenant dans celui du moteur (§69).

<a id="s68"></a>
## 68. Séparation de stems sur la carte graphique (Demucs dans le moteur, 2026-12-13)

**Mesure (RTX 5060 8 Go, morceau de 4 minutes, `essai-demucs-gpu.py`).** 62,5 s sur le processeur contre 5,7 s sur la carte en 6 stems ; 65,5 s contre 5,7 s en 4 stems. Au plus 0,76 Go de carte réservés. En mode flux, le moteur chargé laisse environ 2,6 Go libres, mais environ 0,5 Go seulement pendant une génération.

**Fonctionnement.**
- `install.sh` et `install.bat` installent `demucs==4.1.0`, `julius`, `lameenc` et `sphn` dans `.venv` (le moteur), avec `--no-deps` : il a déjà torch avec CUDA, numpy, einops, pyyaml, tqdm, safetensors et huggingface_hub.
- Le serveur lance `demucs_separate.py` avec le Python du moteur, puis avec celui des outils audio (processeur) si le premier ne peut pas importer Demucs (code `no-demucs` : mise à jour par simple `git pull`, ou fichier refusé par Smart App Control) ou s'arrête sans réponse (plantage, `no-output`).
- Le script prend la carte si elle est NVIDIA (`torch.version.cuda`), qu'au moins 1,5 Gio y est libre et que `DEMUCS_DEVICE` ne vaut pas `cpu`. Il l'écrit : `[demucs] Appareil : cuda (...)` ou `cpu (...)`.
- Lire la mémoire libre ouvre une session sur la carte, qui y reste jusqu'à la fin du processus. Un processus qui a touché la carte sans pouvoir s'en servir (trop peu de mémoire libre, erreur de la carte, manque de mémoire en cours de route) ne sépare donc pas sur le processeur : il répond `retry-cpu`, et le serveur relance la séparation dans un nouveau processus, avec `DEMUCS_DEVICE=cpu`.
- Pendant qu'une génération attend ou tourne, le serveur impose `DEMUCS_DEVICE=cpu`. À l'inverse, une génération mise en file pendant une séparation sur la carte attend qu'elle finisse (2 minutes au plus), comme pour la pochette IA.
- Les pistes et les MIDI déjà faits sont gardés dans `app/server/temp/demucs-staging` (2 Go au plus, les moins récemment utilisés partent). Autre taille : `STEMS_KEEP_GB=5`. Pour tout refaire, Studio arrêté : vider ce dossier.
- Pour forcer le processeur : `DEMUCS_DEVICE=cpu` avant `./run.sh` (ou `set DEMUCS_DEVICE=cpu` avant `run.bat`).

**Limites connues.**
- Une génération lancée hors de la file du Studio (la page Gradio du moteur) n'attend pas : la séparation se replie alors sur le processeur, mais cette génération peut manquer de mémoire.
- Une séparation demandée pendant une pochette IA reste sur le processeur, comme pendant une génération. À l'inverse, une pochette qui démarre pendant une séparation sur la carte ne l'attend pas (risque faible : la séparation prend environ 0,8 Go pendant une dizaine de secondes). Un entraînement LoRA ne compte pas non plus.

<a id="s69"></a>
## 69. Un seul environnement Python : Demucs et basic-pitch dans le moteur (2026-12-13)

**Avant.** Deux environnements : celui du moteur, et celui des outils audio (`app/server/demucs-venv`, `.venv-demucs`), avec un PyTorch processeur, Demucs en double (le moteur l'avait déjà pour la carte, §68) et basic-pitch.

**Constat.** Avec les versions exactes du moteur (`python-constraints.txt`, setuptools 84.2.1), les dépendances réelles de basic-pitch se résolvent sans changer aucune version du moteur, sous Windows comme sous Linux. Il y a 23 paquets en plus, dont onnxruntime (74 Mo) et scikit-learn (34 Mo). Un seul obstacle : resampy importe `pkg_resources`, absent depuis setuptools 82, pour un seul appel (`pkg_resources.resource_filename`). basic-pitch l'importe au chargement mais ne s'en sert que pour « sonifier » des notes. Avec la correction, la gamme de test est convertie exactement (8 notes, 3,1 s).

**Correctif.**
- `install.sh` et `install.bat` installent `audio-tools-requirements.txt` (racine du dépôt) dans le moteur, avec `--no-deps` : 23 paquets figés, plus `basic-pitch==0.4.0`.
- L'étape 7 applique `patch-resampy.py` (même principe que `patch-pytorch-wavelets.py` : fichier trouvé sans importer resampy, idempotent).
- Les installateurs passent de 13 à 12 étapes.
- Une fois que le moteur charge les deux outils, les anciens environnements sont supprimés : `app/server/demucs-venv`, `app/server/basic-pitch-venv`, `.venv-demucs`, `.venv-basicpitch`.
- Après un simple `git pull`, le serveur essaie le moteur, puis les anciens environnements tant qu'ils existent. `basic_pitch_convert.py` répond `no-basic-pitch` quand il ne peut pas importer basic-pitch.
- Windows : un groupe `tools` de `check-imports.py` charge Demucs, basic-pitch et leurs fichiers natifs (lameenc, sphn, onnxruntime, soxr), dans le contrôle final d'`install.bat` et l'attente de `run.bat`. Seul un refus de Smart App Control y fait attendre : un paquet absent ou un resampy non corrigé est seulement signalé (`[tools] indisponible : ...`), sinon une installation facultative ratée ferait attendre 20 minutes à chaque lancement.
- Sous Windows, les anciens environnements sont supprimés après le contrôle final (juste après l'installation, Smart App Control refuse souvent encore les nouveaux fichiers natifs). Sous Linux, à l'étape 7.
- Le modèle de Demucs n'est plus téléchargé pendant l'installation : il l'est à la première séparation, s'il n'est pas déjà dans `models/`.

**Si la conversion MIDI échoue avec `pkg_resources`.** `patch-resampy.py` n'a pas pu corriger le fichier, par exemple parce qu'une autre version de resampy est installée. Relancer `.venv/bin/python patch-resampy.py` (ou `.venv\Scripts\python.exe patch-resampy.py` sous Windows) : le script dit ce qu'il trouve.

**Mise à jour (2026-12-13, test sous Windows).** Avec scikit-learn installé dans le moteur, le contrôle `[main]` attendait Smart App Control pour peft et lightning : `DLL load failed while importing _pairwise_fast` (et `_radius_neighbors_classmode`), deux fichiers de scikit-learn, que peft et lightning chargent au démarrage dès qu'il est présent. basic-pitch convertit sans lui (seuls `librosa.segment`, `librosa.decompose` et `mir_eval.segment` s'en servent) : il est retiré d'`audio-tools-requirements.txt`, qui compte donc 23 paquets. Le moteur démarre de nouveau sans charger scikit-learn.
