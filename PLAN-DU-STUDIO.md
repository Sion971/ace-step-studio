# Le Studio en une page

*Qui appelle qui, qui tient la carte, où chaque résultat est gardé, et où aller pour changer quelque chose.
Les règles détaillées sont dans `AGENTS.md`. Un test (`app/projectMap.test.ts`) refuse un fichier nommé ici qui n'existe plus, et un fichier du serveur
qui n'y est pas.*

## Trois programmes

```mermaid
flowchart LR
  subgraph nav[Navigateur]
    page["Page React<br/>app/"]
    editeur["Éditeur multipiste<br/>app/server/audio-editor"]
  end
  subgraph srv["Serveur, port 3001<br/>app/server"]
    routes[routes] --> services[services]
  end
  moteur["Moteur, port 8001<br/>ACE-Step-1.5"]
  outils["Programmes lancés à la demande<br/>Whisper, Demucs, basic-pitch, ffmpeg,<br/>pochette IA, outils de modèles, entraînement"]
  disque[("Base SQLite<br/>et fichiers audio")]
  page -- "/api" --> routes
  editeur -- "/api" --> routes
  services -- "/v1/studio" --> moteur
  services --> outils
  services --> disque
```

- **Le serveur est le chef.** `run.sh` ou `run.bat` le lance ; il lance le moteur, le surveille et le relance (`services/pipeline-manager.ts`).
- **La page ne parle qu'au serveur**, jamais au moteur.
- **Un dossier est commun à la page et au serveur** : `app/shared` (les champs d'une génération, la table des modèles).

## Le trajet d'une chanson

1. **Créer** (`CreatePanel.tsx`) prépare les réglages (`utils/generationSettings.ts`) et la requête (`components/generationRequest.ts`).
2. **`routes/generate.ts`** garde les champs connus et enregistre la demande.
3. **La file** (`services/acestep.ts`) attend que la carte soit libre, puis demande la chanson au moteur (`services/engine-generate.ts`).
4. **`services/finished-songs.ts`** range la chanson dans la bibliothèque, que la page soit ouverte ou non.
5. **La pochette IA**, si elle est demandée, passe après (`services/cover-jobs.ts`).

La page suit l'avancement (`components/useGenerationJobs.ts`) mais n'y change rien. Après un arrêt brutal, les chansons finies et pas encore rangées sont
reprises au démarrage suivant.

## Qui tient la carte graphique

Tout passe par `services/work.ts`, qui sait qui travaille et qui tient la carte.

| Travail | Si la carte est prise |
|---|---|
| Chanson | attend son tour |
| Pochette IA | attend la fin des chansons |
| Séparation des pistes, Whisper | passe sur le processeur |
| Analyse, préparation d'un jeu de données | passe par le moteur, un travail à la fois |
| Entraînement, banc d'essai | a la carte pour lui seul ; ne démarre pas si le moteur travaille |
| Fusion, conversion bf16, fusion de LoRA | n'utilise pas la carte (processeur et mémoire) |

Tant qu'un de ces travaux dure, le Studio ne s'arrête pas avec sa page.

## Où chaque chose est gardée

| Quoi | Où |
|---|---|
| Chansons, playlists, espaces de travail, réglages | la base `app/server/data/acestep.db` |
| Fichiers audio, pochettes, imports | `app/server/public/audio` |
| Mots entendus par Whisper pour une vidéo | à côté de l'audio, `<audio>.words.json` |
| Pistes séparées et MIDI | 2 Go au plus, les plus anciens effacés d'abord (`services/kept-results.ts`, réglage `STEMS_KEEP_GB`) |
| Projets de l'éditeur | `studio-projects`, à côté de la base |
| Choix du VAE | `engine-vae.txt`, à côté de la base |
| Profil de la machine (carte, mode normal ou flux) | `hardware_profile.env`, écrit par `write-hardware-profile.py` |
| Modèles | `ACE-Step-1.5/checkpoints` |
| LoRA entraînés ou installés | `ACE-Step-1.5/lora_output` |

## Le serveur, sujet par sujet

*Les fichiers de `app/server/src/routes` (ce que la page appelle) et de `app/server/src/services` (ce qui fait le travail). Les routes appellent les
services, jamais l'inverse : un test le refuse (`services/layers.test.ts`), et un autre refuse un fichier absent de ce tableau.*

| Sujet | Routes | Services |
|---|---|---|
| Faire une chanson | `generate.ts`, `writing.ts` | `acestep.ts`, `engine-generate.ts`, `track-tasks.ts`, `track-mix.ts`, `finished-songs.ts`, `generation-errors.ts`, `generation-log.ts`, `empty-style.ts`, `lyrics-duration.ts`, `sung-lyrics.ts`, `song-title.ts`, `seed-info.ts`, `gradio-audio-ext.ts`, `workspace-file.ts` |
| Le moteur et la machine | `pipeline.ts`, `machine.ts` | `pipeline-manager.ts`, `engine-folder.ts`, `engine-door.ts`, `engine-task.ts`, `engine-service.ts`, `engine-return.ts`, `engine-port.ts`, `engine-available.ts`, `engine-error.ts`, `hardware-mode.ts`, `gpu-stats.ts`, `windows-block-hint.ts`, `quantization-switch.ts` |
| Qui travaille, arrêt avec la page | `presence.ts` | `work.ts`, `studio-busy.ts`, `presence.ts`, `open-browser.ts` |
| Modèles | `models.ts` | `installed-models.ts`, `model-download-run.ts`, `loaded-models.ts`, `model-switch.ts`, `model-folder.ts`, `model-downloads.ts`, `model-download-jobs.ts`, `download-tracker.ts`, `lm-startup.ts`, `vae-choice.ts` |
| LoRA | `lora.ts`, `lora-hub.ts`, `lora-hub-router.ts` | `lora-state.ts`, `lora-available.ts`, `lora-engine-status.ts`, `lora-compat.ts`, `lora-text.ts`, `lora-hub.ts`, `lora-hub-studio.ts`, `lora-catalog.ts`, `lora-sidecar.ts`, `lora-export.ts`, `lora-trash.ts` |
| Entraînement | `training.ts` | `training-runner.ts`, `training-resume.ts`, `training-files.ts`, `training-info.ts`, `training-audio-path.ts`, `engine-dataset.ts`, `dataset-paths.ts`, `dataset-settings.ts` |
| Outils et banc d'essai | `tools.ts`, `benchmark.ts` | `tool-runs.ts`, `disk-space.ts`, `benchmark.ts`, `benchmark-instance.ts`, `benchmark-suite.ts` |
| Bibliothèque | `songs.ts`, `trash.ts` (la corbeille), `playlists.ts`, `users.ts`, `saved-styles.ts`, `referenceTrack.ts`, `studio-projects.ts` | `song-fields.ts`, `song-trash.ts`, `studio-projects.ts`, `playlist-imports.ts`, `audio-cover.ts`, `audio-kinds.ts`, `audio-duration.ts`, `local-audio.ts`, `id3-tagger.ts`, `cleanup.ts`, `leftovers.ts` |
| Sauvegarde et restauration | `backup.ts` | `library-paths.ts`, `library-backup.ts`, `library-restore.ts`, `restore-at-start.ts` |
| Pochettes | — | `ai-cover.ts`, `cover-jobs.ts`, `cover-seed.ts`, `gradient-cover.ts` |
| Son : conversion, volume, mastering | `loudnorm.ts` | `audio-transcode.ts`, `audio-fallback.ts`, `mastering.ts`, `run-tool.ts` |
| Pistes séparées, MIDI, partition | `demucs.ts`, `midi.ts`, `sung-words.ts` | `stem-card.ts`, `kept-results.ts`, `kept-audio-results.ts`, `sung-words.ts` |
| Écouter une chanson : analyse, Whisper, paroles minutées | `audio-analysis.ts` | `audio-analysis.ts`, `track-analysis.ts`, `whisper.ts`, `song-words.ts`, `words-file.ts`, `lyrics-align.ts`, `lyrics-structure.ts`, `word-timing.ts` |
| Vidéos | `render-video.ts` | `simple-video.ts`, `video-words.ts` |
| Accès et réglages | `auth.ts`, `settings.ts` | `local-only.ts`, `allowed-origin.ts`, `lan-pin.ts`, `main-csp.ts` |

`generate.ts`, `models.ts`, `writing.ts` (aide à l'écriture) et `machine.ts` (limites, état de la carte) répondent tous sous `/api/generate`.

## Je veux changer…

| Quoi | Où aller |
|---|---|
| Ajouter un réglage de génération | `app/shared/generation-params.ts`, puis `utils/generationSettings.ts` et `services/acestep.ts` |
| Ajouter un modèle | `app/shared/models.ts` et `ACE-Step-1.5/acestep/model_downloader.py` |
| Ajouter un outil long (sur des modèles) | la table `TOOLS` de `routes/tools.ts`, un script dans `app/server/scripts` |
| Ajouter un travail qui prend la carte | `services/work.ts` |
| Afficher l'état du moteur | `app/services/engineStatus.ts` |
| Demander autre chose au serveur | un fichier de `app/services`, avec `app/services/request.ts` ; un test (`app/services/request.test.ts`) refuse qu'un autre fichier de la page appelle `fetch` lui-même |
| Demander au serveur les modèles ou l'état du PC | `app/services/modelsApi.ts`, et nulle part ailleurs (un test le refuse) |
| Ajouter une information à une chanson | les quatre endroits listés dans `AGENTS.md`, partie « Database » |
| Un texte de l'interface | `app/i18n`, dans les six langues |
| Ce que le moteur sait faire | `studio_api/routes.py`, puis `services/engine-service.ts` |
| Les pages et leur adresse | `components/useAppNavigation.ts` et `App.tsx` |
| L'onglet Créer | `CARTOGRAPHIE-CreatePanel.md` |
| Le reste de la page | `CARTOGRAPHIE-App.md` |

## Les autres papiers

| Fichier | Pour |
|---|---|
| `AGENTS.md` | les règles du code |
| `TROUBLESHOOTING.md` | les pannes connues et leur cause |
| `CHANGELOG.md` | ce qui a changé, version par version |
| `ENGINE_PATCHES.md` | ce que le Studio change dans le moteur officiel |
