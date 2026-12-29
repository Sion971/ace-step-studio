# Le Studio en une page

*Qui appelle qui, qui tient la carte, où chaque résultat est gardé, et où aller pour changer quelque chose.
Les règles détaillées sont dans `AGENTS.md`. Un test (`app/projectMap.test.ts`) refuse un fichier nommé ici qui n'existe plus.*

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

## Je veux changer…

| Quoi | Où aller |
|---|---|
| Ajouter un réglage de génération | `app/shared/generation-params.ts`, puis `utils/generationSettings.ts` et `services/acestep.ts` |
| Ajouter un modèle | `app/shared/models.ts` et `ACE-Step-1.5/acestep/model_downloader.py` |
| Ajouter un outil long (sur des modèles) | la table `TOOLS` de `routes/tools.ts`, un script dans `app/server/scripts` |
| Ajouter un travail qui prend la carte | `services/work.ts` |
| Afficher l'état du moteur | `app/services/engineStatus.ts` |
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
