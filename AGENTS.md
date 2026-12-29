# ACE-Step Studio — Agent Guidelines

## Project Overview

ACE-Step Studio is a local AI music studio built on the ACE-Step 1.5 pipeline, for Linux and Windows. `install.sh` / `install.bat` set up a Python virtual environment (`.venv/`) and the web app; `run.sh` / `run.bat` start the engine and the web server together.

**GitHub:** https://github.com/Sion971/ace-step-studio (a standalone repository, not a GitHub fork)
**Origin:** started as a fork of [timoncool/ACE-Step-Studio](https://github.com/timoncool/ACE-Step-Studio) 1.x, itself built on [fspecii/ace-step-ui](https://github.com/fspecii/ace-step-ui). The two projects no longer share code: timoncool's 2.0 is a separate rewrite. Credits and the MIT licence are kept (see README and LICENSE).

**The whole on one page:** `PLAN-DU-STUDIO.md` (in French): who calls whom, who holds the card, where each result is kept, where to go to change something.

## Architecture

```
ace-step-studio/
├── run.sh / run.bat           # Launcher: engine + web server (port 3001)
├── install.sh / install.bat   # First-time setup
├── .venv/                     # Python virtual environment (created by install)
├── models/                    # HuggingFace model cache
├── ACE-Step-1.5/              # ML pipeline (FastAPI on port 8001)
│   ├── acestep/               # Python package
│   │   ├── acestep_v15_pipeline.py  # Main entry point
│   │   ├── llm_inference.py         # 5Hz LM (vLLM/nanovllm)
│   │   ├── api/http/                # FastAPI routes (/v1/init, /v1/models, /health)
│   │   └── studio_api/              # The routes the Studio calls (/v1/studio/...)
│   └── checkpoints/           # DiT + LM model weights
└── app/                       # Web application
    ├── index.html             # Entry point (everything bundled by Vite, no CDN)
    ├── App.tsx                # Root component: joins the hooks (CARTOGRAPHIE-App.md)
    ├── components/            # React components
    │   ├── CreatePanel.tsx    # Generation UI (Simple + Custom modes)
    │   ├── SongList.tsx       # Song list with model badges + generation time
    │   ├── RightSidebar.tsx   # Song details panel
    │   ├── Sidebar.tsx        # Left sidebar (GPU stats, navigation)
    │   └── ...
    ├── shared/                # Read by the page and the server (generation fields, models)
    ├── services/api.ts        # API client
    ├── context/I18nContext.tsx # i18n provider
    ├── i18n/                  # Translations (en, fr, ru, zh, ja, ko)
    ├── types.ts               # TypeScript interfaces
    ├── dist/                  # Vite production build (served by Express)
    └── server/                # Express backend (port 3001)
        ├── src/index.ts       # Server entry + static serving + pipeline manager
        ├── src/config/        # Config (ports, paths, pipeline settings)
        ├── src/routes/        # API routes (songs, generate, pipeline, etc.)
        ├── src/services/
        │   ├── pipeline-manager.ts  # Spawns/monitors/restarts Python process
        │   ├── acestep.ts           # Job queue, generation logic
        │   ├── engine-task.ts        # Tasks of the engine (JSON routes)
        │   └── storage/             # Local file storage
        └── src/db/            # SQLite migrations + connection pool
```

## Three-Process Architecture (Single Terminal)

Express is the supervisor. One `run.bat` → one terminal window:

1. **Express** (port 3001) — API server + serves Vite build as static files
2. **Python engine** (port 8001) — ML pipeline, spawned as child process by Express
3. **Vite** — NOT running in prod. Only while working on the page (see Development)

Pipeline Manager (`pipeline-manager.ts`):
- Spawns Python with `child_process.spawn()`, pipes stdout/stderr with `[Engine]` prefix
- Parses stdout for readiness: `"Running on ..."` → state becomes `ready`
- Health check: polls `GET /health` every 10s; restarted after 120 s of silence at least (`ACESTEP_GENERATION_TIMEOUT` if longer, or `PIPELINE_HEALTH_TOLERANCE_SEC`): the language model answers nothing while it decodes
- Auto-restart with exponential backoff (500ms → 15s, max 10 attempts)
- Graceful shutdown: `taskkill /pid PID /T /F` on Windows
- Opens browser automatically when pipeline is ready (first start only)
- Auto-finds free port if 3001 is busy (tries up to +10)

## Studio → engine

The server calls the engine through its own JSON routes (`ACE-Step-1.5/acestep/studio_api/`):

| Route | What for | Server side |
|-------|----------|-------------|
| `POST /v1/studio/generate` | a generation (task) | `services/engine-generate.ts` |
| `GET` / `POST /v1/studio/service` | the settings in use / reload the models with some of them changed (task) | `services/engine-service.ts` |
| `POST /v1/studio/lora/{load,unload,scale,enabled}` | the LoRA; the answer is the engine's own sentence | `services/engine-service.ts` |
| `POST /v1/studio/analyze` | audio analysis (task) | `services/engine-service.ts` |
| `/v1/studio/dataset/...` | the training dataset, held by the engine (`GET /v1/studio/dataset` gives it back to a tab that comes back): load, samples, edit, settings, save, tensors, label (task), preprocess (task) | `services/engine-dataset.ts` |
| `GET /v1/studio/tasks/<id>` | where a task stands | `services/engine-task.ts` |

Generations, reloads, analyses, labelling and preprocessing run one at a time (`tasks.engine_lock`). The engine is
started with `--no-page` (`studio_api/server.py`): the routes alone, Gradio is not even imported. What
the routes do is not in the page's code: `studio_api/song.py` (generation), `reload.py` (models), `analysis.py` and
`training/dataset_actions.py` (datasets). These must not import gradio (`studio_api/no_gradio_test.py`); the page's handlers call them.
`ENGINE_PAGE=true` builds the page too, on the same port; `run.sh --gradio-only` runs it alone. Gradio is not in the `.venv`:
`gradio-page.py` puts `page-requirements.txt` in `page-packages/` when the page is asked for, first on its `PYTHONPATH`. A training is a separate process
(`services/training-runner.ts`), the engine being stopped meanwhile.

## Songs, the card, and who is working

- **A song belongs to the server from the request to the library** (`services/finished-songs.ts`). The queue calls `finishSong` when the engine is done; the status route only reads. Never store a result in a route that the page has to call.
- **`services/work.ts` knows who is working and who holds the card.** Anything that lasts (a process, an engine task) calls `work.begin(name, { card, stop })` and `end()` on every path. The Studio does not stop with its page while `work.busy()`.
- The rules: a song waits for the holder of the card; stems and Whisper go to the processor when `work.isCardTaken()`; the AI cover waits for the songs; a training or a benchmark has the card alone (`blockWhileTraining` on the routes that use it), and a training starts only when the engine is idle.
- The tools that write models (bf16, merge, LoRA bake): one entry in `TOOLS` (`routes/tools.ts`), run by `services/tool-runs.ts`; the script writes one JSON event per line and ends with `done` or `error`. The bake reads an adapter with the engine's `small_gpu_stream_lora.py`.
- What the engine runs: `services/loaded-models.ts`.
- **Results worked out from an audio are kept** (`services/kept-results.ts`: stems, MIDI), found by the audio's bytes and what was asked. Change the `VERSION` of a route when what it produces changes.

## What the page and the server share: `app/shared`

Read by both, so nothing is imported there (neither React nor Node). The server imports it as `../../../shared/<file>.js`.

- `generation-params.ts`: the fields of a generation. A new setting is one line in the type and one in `GENERATION_FIELDS`; the page then sends it and the server keeps it with the song. What the engine does with it: `buildGenerationRequest` in `services/acestep.ts`. How the panel saves and restores it: `utils/generationSettings.ts`.
- `models.ts`: every model, once (name, size, VRAM, steps, repository), the default one, and the rules read from a name (`isTurboModel`, `isPureBaseModel`). Never write a list of models elsewhere: a test refuses it.

## The engine's state in the page

`app/services/engineStatus.ts` asks `/api/generate/model-status` every 2 s for everybody: `watchEngine(listener)`. Never add a timer on that route. A value needed once, at the opening of a window, can be read directly.

## Model Switching

Models switch **in-process**, NO process restart: Express `/api/generate/switch-model` → `reloadEngine({...})` →
`POST /v1/studio/service`.

- Send only what changes. The engine holds the settings it runs with (`studio_api/service.py`, `SETTINGS`) and keeps the rest.
- The Studio's VAE choice goes with every reload (`withKeptVae`).
- A model that does not load makes the task fail with the first line of the engine's status.
- Frontend polls `/api/generate/model-status` for state transitions: `unloading → loading → ready`
- LM model/backend dropdowns sync from server on every health poll (with `lmEditingRef` guard to not overwrite while user is editing)

**NEVER spawn a new engine process to switch models.** Do not use `/v1/init` either: it does not update these settings.

## Generation Args (Express → Python)

Generation params are sent as **named fields**: `FIELDS` in `studio_api/generation.py`, filled by `buildGenerationRequest()` in
`services/acestep.ts`. A missing or unknown field is refused by name (422). When adding a new param: `generation_wrapper()` in the
engine, `FIELDS`, `buildGenerationRequest()`, and `app/shared/generation-params.ts`.

**Default LM:** `acestep-5Hz-lm-0.6B` (`services/lm-startup.ts`) with the `pt` backend.

## Database

SQLite via `better-sqlite3`. DB file: `app/server/data/acestep.db`.

Key tables: `songs`, `users`, `playlists`, `playlist_songs`, `liked_songs`, `generation_jobs`. An older library may also hold `comments`, `followers` and `contact_submissions`, left over from the online version: nothing reads them.

Songs table notable columns:
- `dit_model`, `lm_model`, `lm_backend` — which models generated the track
- `generation_time` — seconds from job start to completion (INTEGER)
- `generation_params` — full params JSON

When adding a new song field, there are four places:
1. `migrate.ts` — `ALTER TABLE songs ADD COLUMN ...`
2. `app/server/src/db/song-columns.ts` — add the column to `SONG_COLUMN_NAMES`. Every route that returns songs (`songs.ts`, `playlists.ts`, `users.ts`, the search in `index.ts`) selects `${SONG_COLUMNS}`; `routes/song-fields.test.ts` checks that each of them returns every column.
3. `app/services/songMapper.ts` — `toSong()`, the one conversion from a server row (snake_case) to the app's `Song`. App.tsx, SongProfile, UserProfile, SearchPage and the playlists (`services/playlistSongs.ts`) all go through it. Read `s.snake_case ?? s.camelCase` (it also receives objects already converted).
4. `types.ts` — `Song` interface (and the raw `Song` of `services/api.ts` if a component reads the raw field).

Writing a field is separate: `acestep.ts` (`job.result`) and the one INSERT of `services/finished-songs.ts` (the model fields come from what the engine runs, `services/loaded-models.ts`, NOT from `params.*`).

Never write a new hand-made `{ id: s.id, title: s.title, ... }` conversion: that is how fields used to get lost (each place had its own subset).

## The engine (`ACE-Step-1.5/`)

`ACE-Step-1.5/` is a patched copy of the official engine. `ENGINE_PATCHES.md` lists every file that differs from the official commit it started from (e34ab47, 2026-04-30), with the Studio commits behind each change. After changing the engine, regenerate it: clone the official repository, check out e34ab47, then `python3 engine-patches.py <that checkout>`.

Its unit tests (about 1 650, no model, no card) run in CI, job `engine` of `.github/workflows/ci.yml`. To run them on this machine, from `ACE-Step-1.5/` with the Studio's venv:

```bash
uv pip install --python ../.venv pytest   # once
CUDA_VISIBLE_DEVICES= ../.venv/bin/python -m pytest -q -p no:cacheprovider -o python_files="*_test.py test_*.py" acestep
```

When a change to the engine breaks a test, decide which is right: the test describes the old behaviour (update it, and say why in its docstring) or the change broke something (fix the code). On 2026-12-02 the 40 tests that failed were all old (39 fail the same way in the official engine at e34ab47).

## i18n

6 languages: `en`, `fr`, `ru`, `zh`, `ja`, `ko`. Files in `app/i18n/`.

- All user-visible strings MUST use `t('key')` from `useI18n()`
- Every component using `t()` MUST have `const { t } = useI18n()` and `import { useI18n } from '../context/I18nContext'`
- Universal terms (Facebook, GPU, VRAM) stay hardcoded — no point translating
- Server-side stage names (`starting`, `generating`) are i18n keys, translated on frontend

## Frontend Build

- `npx vite build` → outputs to `app/dist/`
- Express serves `dist/` as static files in production
- No CDN: Tailwind (`@tailwindcss/vite`), React and Lucide are bundled by Vite from `node_modules`
- Helmet CSP (main page, `app/server/src/services/main-csp.ts`): scripts from `'self'` only — no inline script, no eval, no outside host. Do not add an inline `<script>` to `index.html`. `/editor` and `/demucs-web` set their own looser policy
- After ANY frontend change, run `vite build` to update `dist/`

## Key Rules

1. **Never spawn new engine processes** — use `reloadEngine()` for model switching
2. **Always rebuild dist/** after frontend changes — prod serves static files
3. **One conversion for songs**: `toSong()` in `app/services/songMapper.ts`. See Database for a new field
4. **Every `t()` needs `useI18n()`** — missing import crashes the entire app
5. **Test in browser** — check console for errors after changes
6. **Default model:** `DEFAULT_DIT_MODEL` in `app/shared/models.ts` (XL Turbo bf16); the machine's profile chooses a lighter one on a small card
7. **Default LM:** `acestep-5Hz-lm-0.6B` (smallest, fastest)
8. **Portable app** — no internet dependency at runtime
9. **Troubleshooting docs** — a new problem goes in the matching file of `docs/troubleshooting/` under the next free number (`## 65. …` with `<a id="s65"></a>` before it), and gets a row in the `TROUBLESHOOTING.md` index. Numbers never change: code and CHANGELOG cite them as « §N ». `CHANGELOG.md` keeps the recent months; older entries go to `docs/changelog/`.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `MANAGE_PIPELINE` | `false` | `true` for Express to spawn Python; `run.sh` and `run.bat` set it |
| `INIT_LLM` | `true` | Set `false` to skip LM loading (`run.sh --no-lm`) |
| `LM_MODEL` | `acestep-5Hz-lm-0.6B` | LM model name |
| `LM_BACKEND` | `pt` | LM backend: `pt` or `vllm` |
| `PYTHON_PATH` | set by `run.sh` / `run.bat` (`.venv`) | Path to Python executable |
| `ACESTEP_PATH` | `./ACE-Step-1.5` | Path to ML pipeline directory |
| `DEFAULT_MODEL` | `acestep-v15-xl-turbo-bf16` | DiT model to load on startup |
| `PORT` | `3001` | Express server port |
| `ACESTEP_PORT` | `8001` | Engine port |
| `ENGINE_PAGE` | `false` | Set `true` to also build the engine's own Gradio page (http://127.0.0.1:8001); needs `page-packages/`, made by `gradio-page.py` |
| `PYTORCH_ALLOC_CONF` | `expandable_segments:True` | VRAM fragmentation mitigation |

## Development

```bash
# The Studio, page included (port 3001)
./run.sh            # or run.bat

# The page alone with hot reload (port 3000), the Studio running beside it
cd app && npm run dev

# Rebuild the page after changes (run.sh does it by itself when a file is newer)
cd app && npx vite build
```

## Video Studio

Video generator lives in `app/components/VideoGeneratorModal.tsx`: the song's cover and its synchronised lyrics, made
into an MP4 by ffmpeg on the server (no effect, no frame drawn in the browser).

**Flow:**
1. The browser draws one still (`app/services/simpleVideo.ts`, `composeCoverStill`): blurred cover + sharp cover, or the
   cover alone full frame; title and artist (`fitTitle` shrinks, then wraps on two lines). The window shows this still
   as the preview, with the lyrics and the waveform drawn over it at the sizes ffmpeg uses.
2. `POST /api/render-video/simple` (`app/server/src/routes/render-video.ts`): the LRC becomes ASS subtitles
   (`server/src/services/simple-video.ts`, `lrcToAss`, line or karaoke, next line pinned under the sung one), ffmpeg
   loops the still (read once a second, YUV from the start), optional zoom and waveform, NVENC or libx264.
3. Sound: as it is, levelled to -14 LUFS (two-pass loudnorm), or mastered with a preset of the Mastering window
   (`server/src/services/mastering.ts`) then levelled. H.264 High, keyframe every 2 s, BT.709, AAC 256k 48 kHz.
4. Log line: `[Render] simple: WxH, N s of song in X s (encoder, options, loudness ...), size`.

**LRC (timestamped lyrics):**
- Generated by ACE-Step via DiT cross-attention alignment (`auto_lrc=true`)
- Stored in `songs.lrc_content` (TEXT column)
- Parsed by `parseLrcEntries` in `app/server/src/services/simple-video.ts` for the videos
- Comes back in `lrcs` of the task's result (`services/engine-generate.ts`)
- Section markers (`[Verse]`, `[Chorus]`, etc.) = any `[text in brackets]`

**Lucide icons:** removed from CDN importmap, bundled from node_modules by Vite.

## Known Tech Debt

- [ ] LRC timestamps from ACE-Step can be inaccurate (cross-attention alignment is approximate)
- [ ] torchao INT8 quantization crashes after 7-8 GPU↔CPU offload cycles (AffineQuantizedTensor memory corruption)
- [ ] `routes/generate.ts` still holds the models, the downloads and the system readings beside the generation
- [ ] macOS support (Windows and Linux are supported)

## Commits

Do not add `Co-Authored-By`, `Claude-Session` or "Generated with Claude Code" lines to commit messages or pull request descriptions.
