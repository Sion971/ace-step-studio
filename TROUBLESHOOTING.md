# TROUBLESHOOTING — ACE-Step Studio

Problèmes rencontrés depuis le portage sous Linux Mint 22 (Ubuntu 24.04),
RTX 5060 8 Go, PyTorch 2.10.0+cu128 à l'origine (aujourd'hui 2.11.0+cu128 ou
2.14.1+cu130 selon la pile choisie, voir §33), Python 3.12.3, puis sous Windows
et sur de petites cartes. Chacun a demandé un temps de diagnostic disproportionné
par rapport à la simplicité du correctif.

## Où trouver une section

Le dépannage est rangé par thème dans [`docs/troubleshooting/`](docs/troubleshooting/).
Chaque section garde son numéro : un renvoi « §46 » ou « section 46 » dans le code,
le README ou le CHANGELOG se retrouve dans le tableau ci-dessous.

- [Installation, Linux et Windows](docs/troubleshooting/installation.md) : §1, §2, §9, §33, §37, §45, §46, §47, §48, §55, §64, §65, §67, §68, §69
- [Petites cartes, processeur et VRAM](docs/troubleshooting/materiel.md) : §34, §35, §36, §50, §60, §61, §62, §66
- [Moteur de génération et paramètres](docs/troubleshooting/generation.md) : §11, §12, §13, §15, §16, §17, §19, §20, §21, §22, §23, §24, §31, §54
- [Entraînement LoRA et datasets](docs/troubleshooting/entrainement.md) : §3, §4, §5, §7, §10, §30, §32, §49, §51, §52, §56, §57, §63
- [Modèles et catalogue de LoRA](docs/troubleshooting/modeles.md) : §40, §41, §42, §43, §44, §53
- [Interface et développement](docs/troubleshooting/interface.md) : §6, §8, §14, §18, §29, §38, §39, §58
- [Séparation de pistes et Video Studio](docs/troubleshooting/audio-video.md) : §25, §26, §27, §28, §59

## Toutes les sections

| § | Problème | Thème |
|---|---|---|
| 1 | [`Could not load libtorchcodec` — la génération produit le son mais aucun fichier](docs/troubleshooting/installation.md#s1) | Installation, Linux et Windows |
| 2 | [Le modèle de langue se charge malgré `ACESTEP_INIT_LLM=false`](docs/troubleshooting/installation.md#s2) | Installation, Linux et Windows |
| 3 | [`CUDA out of memory` à l'entraînement LoRA (carte 8 Go)](docs/troubleshooting/entrainement.md#s3) | Entraînement LoRA et datasets |
| 4 | [Le CLI d'entraînement (Side-Step)](docs/troubleshooting/entrainement.md#s4) | Entraînement LoRA et datasets |
| 5 | [Sauvegarde et étiquetage de dataset : Gradio obligatoire](docs/troubleshooting/entrainement.md#s5) | Entraînement LoRA et datasets |
| 6 | [Objets `gr.update()` affichés bruts dans l'UI](docs/troubleshooting/interface.md#s6) | Interface et développement |
| 7 | [Deux dossiers `datasets`](docs/troubleshooting/entrainement.md#s7) | Entraînement LoRA et datasets |
| 8 | [Réflexes de développement](docs/troubleshooting/interface.md#s8) | Interface et développement |
| 9 | [Scripts amont à ne pas exécuter tels quels](docs/troubleshooting/installation.md#s9) | Installation, Linux et Windows |
| 10 | [Qualité des LoRA — attentes réalistes](docs/troubleshooting/entrainement.md#s10) | Entraînement LoRA et datasets |
| 11 | [Son dégradé après changement de modèle — DCW](docs/troubleshooting/generation.md#s11) | Moteur de génération et paramètres |
| 12 | [Mode Simple — charge utile parallèle et divergente](docs/troubleshooting/generation.md#s12) | Moteur de génération et paramètres |
| 13 | [Instrumental — le drapeau est ignoré par le moteur](docs/troubleshooting/generation.md#s13) | Moteur de génération et paramètres |
| 14 | [Glisser-déposer — `dragstart` et `e.target` selon le navigateur](docs/troubleshooting/interface.md#s14) | Interface et développement |
| 15 | [Cover — l'instruction du DiT n'était jamais celle prévue](docs/troubleshooting/generation.md#s15) | Moteur de génération et paramètres |
| 16 | [Artefacts résiduels en cover — « Nouvelle prise » à variance maximale](docs/troubleshooting/generation.md#s16) | Moteur de génération et paramètres |
| 17 | [La graine de génération — quatre pièges](docs/troubleshooting/generation.md#s17) | Moteur de génération et paramètres |
| 18 | [`t()` renvoie la clé — tous les replis i18n étaient morts](docs/troubleshooting/interface.md#s18) | Interface et développement |
| 19 | [Quel moteur tourne réellement](docs/troubleshooting/generation.md#s19) | Moteur de génération et paramètres |
| 20 | [`reference_audio` et `src_audio` sont indépendants — `audio2audio` n'existe pas](docs/troubleshooting/generation.md#s20) | Moteur de génération et paramètres |
| 21 | [Paramètres morts — motif récurrent](docs/troubleshooting/generation.md#s21) | Moteur de génération et paramètres |
| 22 | [Méthode — tester un paramètre de génération](docs/troubleshooting/generation.md#s22) | Moteur de génération et paramètres |
| 23 | [`cover_noise_strength` — un paramètre masqué mais toujours envoyé](docs/troubleshooting/generation.md#s23) | Moteur de génération et paramètres |
| 24 | [Suppression du mode Simple — trois pièges au passage](docs/troubleshooting/generation.md#s24) | Moteur de génération et paramètres |
| 25 | [Video Studio — accumulation mémoire et mort par OOM](docs/troubleshooting/audio-video.md#s25) | Séparation de pistes et Video Studio |
| 26 | [Video Studio — fond vidéo noir (CSP)](docs/troubleshooting/audio-video.md#s26) | Séparation de pistes et Video Studio |
| 27 | [Video Studio — le téléchargement audio et la fausse panne](docs/troubleshooting/audio-video.md#s27) | Séparation de pistes et Video Studio |
| 28 | [Séparation de pistes (Demucs Web) — dépendances distantes et gel mémoire](docs/troubleshooting/audio-video.md#s28) | Séparation de pistes et Video Studio |
| 29 | [Playlists vs Espaces de travail — séparation, et bugs qui en ont découlé](docs/troubleshooting/interface.md#s29) | Interface et développement |
| 30 | [Dataset copié d'une autre installation — chemins audio périmés](docs/troubleshooting/entrainement.md#s30) | Entraînement LoRA et datasets |
| 31 | [« Failed to … » — le vrai message d'erreur de Gradio était masqué](docs/troubleshooting/generation.md#s31) | Moteur de génération et paramètres |
| 32 | [« Appliquer les paramètres » du dataset sans effet](docs/troubleshooting/entrainement.md#s32) | Entraînement LoRA et datasets |
| 33 | [Piles CUDA — 13.0 par défaut, 12.8 et 12.6](docs/troubleshooting/installation.md#s33) | Installation, Linux et Windows |
| 34 | [Profil matériel — modèle par défaut selon la VRAM](docs/troubleshooting/materiel.md#s34) | Petites cartes, processeur et VRAM |
| 35 | [Mode processeur (option 3) — temps mesurés et délai de génération](docs/troubleshooting/materiel.md#s35) | Petites cartes, processeur et VRAM |
| 36 | [Cartes Pascal (GTX 10xx) — « Cannot set version_counter for inference tensor »](docs/troubleshooting/materiel.md#s36) | Petites cartes, processeur et VRAM |
| 37 | [Écran de démarrage (premier lancement)](docs/troubleshooting/installation.md#s37) | Installation, Linux et Windows |
| 38 | [Contrôle des types de l'interface](docs/troubleshooting/interface.md#s38) | Interface et développement |
| 39 | [Textes affichés sans traduction : les trois garde-fous](docs/troubleshooting/interface.md#s39) | Interface et développement |
| 40 | [Installer un LoRA depuis Hugging Face (serveur)](docs/troubleshooting/modeles.md#s40) | Modèles et catalogue de LoRA |
| 41 | [Catalogue de LoRA : l'interface](docs/troubleshooting/modeles.md#s41) | Modèles et catalogue de LoRA |
| 42 | [Modèles : la liste, la VRAM et le téléchargement](docs/troubleshooting/modeles.md#s42) | Modèles et catalogue de LoRA |
| 43 | [Un modèle téléchargé après le démarrage ne se charge pas](docs/troubleshooting/modeles.md#s43) | Modèles et catalogue de LoRA |
| 44 | [Modèle de langage (LM) : téléchargement à la demande](docs/troubleshooting/modeles.md#s44) | Modèles et catalogue de LoRA |
| 45 | [Windows : un seul installateur (`install.bat`)](docs/troubleshooting/installation.md#s45) | Installation, Linux et Windows |
| 46 | [Windows : « Une stratégie de contrôle d'application a bloqué ce fichier »](docs/troubleshooting/installation.md#s46) | Installation, Linux et Windows |
| 47 | [Windows : l'export MP3 échoue (« Could not load libtorchcodec »)](docs/troubleshooting/installation.md#s47) | Installation, Linux et Windows |
| 48 | [Windows : « Demucs environment not found » (séparation de stems) et conversion MIDI](docs/troubleshooting/installation.md#s48) | Installation, Linux et Windows |
| 49 | [Prétraitement LoRA : « 500: Preprocessing failed »](docs/troubleshooting/entrainement.md#s49) | Entraînement LoRA et datasets |
| 50 | [Windows : modèle par défaut selon la VRAM (profil matériel sous Windows)](docs/troubleshooting/materiel.md#s50) | Petites cartes, processeur et VRAM |
| 51 | [Prétraitement LoRA : « spawn UNKNOWN » (Windows)](docs/troubleshooting/entrainement.md#s51) | Entraînement LoRA et datasets |
| 52 | [Prétraitement LoRA : « Expected all tensors to be on the same device »](docs/troubleshooting/entrainement.md#s52) | Entraînement LoRA et datasets |
| 53 | [Menu des modèles : « téléchargé » affiché à tort](docs/troubleshooting/modeles.md#s53) | Modèles et catalogue de LoRA |
| 54 | [Contrôle de santé : le moteur occupé était pris pour un « zombie »](docs/troubleshooting/generation.md#s54) | Moteur de génération et paramètres |
| 55 | [L'interface n'est pas mise à jour après un `git pull` (Windows)](docs/troubleshooting/installation.md#s55) | Installation, Linux et Windows |
| 56 | [« Connection errored out » après l'entraînement (Charger, aperçu, export)](docs/troubleshooting/entrainement.md#s56) | Entraînement LoRA et datasets |
| 57 | [LoKr : rang et alpha ignorés, dossier absent de la liste ; LoRA entraîné sans déclencheur](docs/troubleshooting/entrainement.md#s57) | Entraînement LoRA et datasets |
| 58 | [Pochettes IA locales : l'interrupteur est grisé, ou la pochette reste le dégradé](docs/troubleshooting/interface.md#s58) | Interface et développement |
| 59 | [Video Studio : « La vidéo de fond n'a pas pu être chargée » alors que la vidéo est chargée](docs/troubleshooting/audio-video.md#s59) | Séparation de pistes et Video Studio |
| 60 | [Petite carte graphique (2 Go) : mode « flux »](docs/troubleshooting/materiel.md#s60) | Petites cartes, processeur et VRAM |
| 61 | [Petite carte, PC court en RAM (Windows et Linux) : gel, « Sticky error », réglages retenus](docs/troubleshooting/materiel.md#s61) | Petites cartes, processeur et VRAM |
| 62 | [Carte de 4 à 8 Go : choisir le mode normal ou le mode flux (2026-10-22)](docs/troubleshooting/materiel.md#s62) | Petites cartes, processeur et VRAM |
| 63 | [Entraînement LoRA et LoKr par blocs : tenir sur 2 Go de VRAM (2026-10-31)](docs/troubleshooting/entrainement.md#s63) | Entraînement LoRA et datasets |
| 64 | [Windows : `[Server] Pipeline start error: spawn UNKNOWN` (Smart App Control, 2026-11-07)](docs/troubleshooting/installation.md#s64) | Installation, Linux et Windows |
| 65 | [Moteur : chaque requête échoue avec `get_logger() takes 1 positional argument` (opentelemetry-api 1.46, 2026-12-04)](docs/troubleshooting/installation.md#s65) | Installation, Linux et Windows |
| 69 | [Un seul environnement Python : Demucs et basic-pitch dans le moteur (2026-12-13)](docs/troubleshooting/installation.md#s69) | Installation, Linux et Windows |
| 68 | [Séparation de stems sur la carte graphique (Demucs dans le moteur, 2026-12-13)](docs/troubleshooting/installation.md#s68) | Installation, Linux et Windows |
| 67 | [basic-pitch sans TensorFlow, dans l'environnement de Demucs (Python 3.12, 2026-12-13)](docs/troubleshooting/installation.md#s67) | Installation, Linux et Windows |
| 66 | [Cartes AMD et Intel : installation expérimentale (2026-12-11)](docs/troubleshooting/materiel.md#s66) | Petites cartes, processeur et VRAM |
