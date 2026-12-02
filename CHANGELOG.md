# Changelog

## 2026-12-02

### Project
- **`ENGINE_PATCHES.md` lists what the Studio changed in the engine.** `ACE-Step-1.5/` is a copy of the official engine with months of Studio patches, and nothing said which files differ from the official version, so an update of the engine risked losing them. The copy started from official commit e34ab47 (2026-04-30, between v0.1.7 and v0.1.8; 550 of its 584 Python files were identical when it was imported). Against it: 87 official files changed, 23 files and 33 tests added, 31 official files removed (the Streamlit UI, `ui/studio.html`). Each file comes with the Studio commits that changed it, and the list says how to merge a new official release. `engine-patches.py` regenerates it from an official checkout.

### Fixed
- **Each generation no longer leaves a second copy of its audio.** The engine's output was first copied to the root of the audio folder (`job_<time>_<random>_<n>.flac`), then stored as the song under the user's folder, and the first copy was never deleted: one extra copy of every song and of every rejected variation, 41.7 GB in 1 601 files on one install. The copy is now deleted as soon as its song is stored (kept only when storing failed and the song points to it). `cleanup-engine-copies.py`, at the root, deletes the copies left until now: it lists them, keeps any that a song uses and any younger than an hour, and deletes only after `oui` (`removeEngineCopy` in `services/local-audio.ts`). The mixes of a Lego / Complete generation (`job_…_mix_<n>`) are copies too, and are handled the same way.

### Added
- **Export my library** (Settings → Backup). Months of songs rested on one `acestep.db` and a folder of audio files, with no way to save them from the app. The button downloads a `.tar` made on the fly by the server: a consistent copy of the database (SQLite's online backup, so the Studio can keep running), the audio files and covers, the Studio editor's projects, the LoRAs trained here (those installed from the hub are left out: they download again) and a `MANIFEST.txt` that says where each part goes back. The session key is left out. The archive is written by the system's `tar` and streamed, so gigabytes of audio never sit in memory. A plain link cannot carry the session, so the page first gets a one-time ticket (valid one minute) and then opens the download (`services/library-backup.ts`, `routes/backup.ts`, `components/LibraryBackupSection.tsx`).
- **Export my library: only the files the library uses, and the Studio stays up during the download.** On a real library the audio folder held 53 GB, much of it engine outputs never kept and files of songs deleted long ago: the archive now takes only the files that a song, cover, video, avatar, import or Studio project points to, and the manifest counts what is left out (they stay on disk). And the download started by moving the page to the download address: Firefox then closes the page's presence connection, and with the desktop launcher's quit-on-close the Studio stopped itself about 20 s in, cutting the download and closing the terminal. The download now goes through a link marked `download`, which leaves the page alone, and an export in progress counts as an open page, so the Studio waits for its end. A cancelled download is logged as such, not as a failure. The export also waits for the last bytes to be written before it counts as done.

### Security
- **LAN mode asks other devices for a code.** With `STUDIO_LAN=1`, any device of the network got the first account (`/api/auth/auto`), could log in to any account by its name (`/api/auth/setup`, no password) and read the audio files. Now a request from another device gets nothing (page, API, audio) until that device has entered the code once; it then keeps a cookie for 30 days (HttpOnly, an HMAC of the code with the session key, so changing the code signs every device out). The code is `STUDIO_PIN` (4 characters or more), else 6 random digits made at each start and shown in the terminal (`[LAN] Code for the other devices`). After 5 wrong codes a device waits 10 minutes. This machine is never asked. The code page is plain HTML with no script (`services/lan-pin.ts`).
- **The page no longer asks browsers to switch to https.** The security policy carried helmet's `upgrade-insecure-requests`, which makes a browser on another device turn the page's scripts and forms into https requests that the Studio, served in plain http, never answers, so LAN mode could fail to load. It is off (`services/main-csp.ts`).

### Removed
- **The social features of the online version.** Song comments, following other users (follow, followers, following, the follower counts) and the contact form had server routes (`/api/songs/:id/comments`, `/api/users/:name/follow|followers|following|stats`, `/api/contact`) and client functions, but no screen used them: in a local app they were only code to keep up and doors left open. They are gone, with the unused `follow` translation. The featured songs, creators and playlists of the Search page stay; creators are now ordered by their public songs only. The `comments`, `followers` and `contact_submissions` tables are left in the database, so nothing stored is deleted (test `routes/social-removed.test.ts`).

## 2026-12-01

### Project
- **The repository is no longer a GitHub fork.** It left the fork network of timoncool/ACE-Step-Studio (the two projects no longer share code since its 2.0 rewrite); the whole history and the tags v1.0.0 to v2.0.0 were kept. The README now speaks of "this project" and still credits timoncool/ACE-Step-Studio 1.x and AmbsdOP's ACE-Step UI; the MIT licence and its original copyright are unchanged.
- **`AGENTS.md` says the same**, since coding tools read it first: it pointed to timoncool's repository and said "Forked from". It now names this repository, says where the project came from, and describes the current setup (`.venv/`, `run.sh` / `run.bat`, `install.sh` / `install.bat`) instead of the old portable Windows folders and scripts (`python/`, `node/`, `ffmpeg/`, `run-dev.bat`, `run-no-lm.bat`) that no longer exist. French is listed among the languages.

### Changed
- **One list of song columns, one conversion of a song.** Each of the 9 queries that return songs (my songs, liked, featured, public, a song, its page, a playlist, a user's songs, the search) had its own column list, and the interface had 8 hand-written conversions to its `Song` (4 in App.tsx). They had drifted: the liked list came without BPM, key, time signature, caption or synced lyrics, a song's page without synced lyrics, a playlist with 8 columns; a song's page ignored its cover, and a song added from the recorder got only part of its fields until a reload. The server now selects `SONG_COLUMNS` (`db/song-columns.ts`) everywhere, and the interface converts with `toSong()` (`services/songMapper.ts`) everywhere. Adding a song field now takes 4 places instead of 7, listed in `AGENTS.md`. Tests: `routes/song-fields.test.ts` calls each route on a real SQLite database and checks every column comes back; `services/songMapper.test.ts`.

### Fixed
- **The song list's frame is whole again.** Each panel draws its hairline with a ring, painted 1 px outside the panel, and the row that holds the create panel, the list and the details clips what overflows it: the top and bottom of the frames were cut off, which showed on the near-black song list as two side lines and the ends of the corners. The row now leaves 1 px around the panels on desktop (`md:p-px`, test `components/panelFrame.wiring.test.ts`).
- **Several extra folders for Gradio now work.** `EXTRA_ALLOWED_PATHS` (run.sh / run.bat) is documented as "several folders separated by commas", but the whole value reached the engine as one folder named "a,b", so building a dataset from either failed. The engine now splits each `--allowed-path` on commas (`_expand_allowed_paths` in `acestep_v15_pipeline.py`).
- **The training audio preview only serves audio.** `GET /api/training/audio` served any file of the engine folder, its `.env`, weights and scripts included, to a logged-in page. It now serves only audio files (wav, mp3, flac, ogg, opus, m4a, aac, webm, aiff) of the engine folder, `temp/` and `output/`, and its refusal no longer lists the folders (`services/training-audio-path.ts`).
- **Loudness normalization keeps a true peak of 0 dBTP.** A target of 0 became -1 (`|| -1.0`); an unreadable or out-of-range target (ffmpeg would refuse it) now falls back to the default instead of failing (`parseLoudnormTargets`).
- A repeated key (`checkpoint_path`) is gone from the LoRA dataset preprocessing script; it had no effect.
- **The card's figures no longer freeze the server.** `/system-info`, asked every few seconds by the page, ran `nvidia-smi` synchronously: while it answered (up to its 3 s limit when the driver is busy), the whole server stood still, requests, queue and progress included. It now runs without blocking (`services/gpu-stats.ts`); the 2 s cache and the one-minute pause without an NVIDIA card are unchanged.
- **Closing the Studio waits for the engine to be gone.** The engine got SIGTERM and a SIGKILL was planned 5 s later, but the server exited at once, so the SIGKILL was never sent: an engine stuck (in CUDA, for instance) stayed alive and kept the graphics card. Stopping the engine now waits for it to exit, sends SIGKILL after 5 s if it is still there, and gives up waiting 2 s later at most, so closing never hangs. Stopping the engine before a LoRA training waits the same way, so the training starts once the memory is really free (`services/pipeline-manager.shutdown.test.ts`). An unexpected error caught by the server is logged with its whole stack, not only its message.
- **Cancelling the running generation no longer loses the next one.** With A running and B, C waiting, cancelling A took A out of the queue, then the end of A removed "the first job of the queue", which was by then B: B stayed "queued" forever and C ran. A finished job is now taken out by its id, so B runs next and C waits behind it (test `services/acestep-queue-cancel.test.ts`).

### Removed
- **Code left from the online version.** The share page for social networks (`GET /song/:id` for their bots, `GET /api/oembed`): the Studio only answers this machine, so no bot can reach it. For a browser, that route sent `/song/<id>` to `FRONTEND_URL` (http://localhost:5173 by default, where nothing runs), so reloading a song page led nowhere; the page now handles that address itself, like `/library`. The `esm.sh` import map in `index.html` (React has been bundled by Vite for a long time) and the `esm.sh` and Tailwind CDN hosts in the page's security policy. The paid-tier generation queue (`services/generationQueue.ts`, free/pro tiers, never fed: the "busy" test already counts the queued generations) and its test script, and `scripts/get_limits.py`, called by nothing. `AGENTS.md` no longer describes the CDN, and its debt list no longer lists the stop button or Linux support, both done.
- **An unused automatic model download.** `switchModelIfNeeded` and `ensureModelDownloaded` in `services/acestep.ts` were called by nothing; the second would have blocked the whole server for up to an hour during a download. Models are downloaded by the model menu (`GET /api/generate/download-model`, which streams its progress and does not block).

### Security
- **Each install signs its sessions with its own key.** The key defaulted to a value written in the code and in `.env.example`, the same everywhere, so anyone could make a token the Studio would accept. A random key is now made on first start and kept in `app/server/data/jwt-secret` (owner only, ignored by git); `JWT_SECRET` still wins when it holds the user's own value, never when it holds the old public one. The first start after the update signs the page out once, and it logs in again by itself (`config/jwt-secret.ts`).
- **The engine's audio paths stay in the Studio's folders.** `resolveAudioPath` (reference, source and analysed audio) turned `/audio/../…` into a path out of the audio folder and passed any other absolute path through. It now goes through `studioAudioPath` (`services/local-audio.ts`): a Studio audio URL gives its file in the audio folder, an absolute path is kept only in the Studio folder or Gradio's temporary folder, anything else gives no file.
- **The Studio page runs only its own script files.** Its security policy still allowed inline scripts and `eval` (`'unsafe-inline'`, `'unsafe-eval'`), which would let injected markup run code. The built page has neither: checked in headless Chrome with the strict policy, the page renders the same and logs no policy error (the one `Function('')` probe, in zod, is caught and falls back). The policy moved to `services/main-csp.ts`. The audio editor and Demucs pages keep their own policy.
- **The Studio only answers this machine by default.** The server listened on every network interface, while it hands a token to whoever asks (`/api/auth/auto`, the single-user auto-login): any device of the local network could use it. It now listens on 127.0.0.1, and refuses a request whose `Host` is not `localhost`, `127.0.0.1` or `[::1]`, so a web page cannot reach it either by rebinding its own domain to 127.0.0.1 (DNS rebinding). `STUDIO_LAN=1` brings back the old behaviour (every interface, any name, the "LAN access" lines in the log), for someone who uses the Studio from another device; the Vite dev server follows the same switch (`services/local-only.ts`).
- **No more reading any file through the audio proxy.** `GET /api/generate/audio?path=…`, called by nothing in the Studio and open without a token, read any absolute path of the machine, left the audio folder with `/audio/../`, and fetched any `http` address on the server's behalf. The route is gone. The function behind it, still used to fetch the engine's results, now stays in the audio folder and reads an absolute path only inside the Studio folder or Gradio's temporary folder.
- **The audio editor's staging folder only keeps audio extensions.** A file sent to `POST /api/audio-editor/stage` kept the extension given by the client, and the folder is served on the Studio's address: an `.html` or `.svg` file would have run as a page of the Studio. Any extension other than an audio one (wav, mp3, flac, ogg, opus, m4a, aac, webm, aiff) is now stored as `.wav`.

## 2026-11-29

### Removed
- **The Mashup and Sample modes.** Mashup (parts of two songs separated by Demucs, mixed on A's tempo and key) worked, but after listening tests the result stayed a collage that had to be reworked again and again; Sample (a new song opening on an untouched clip) had been greyed out since its join after the clip stayed unnatural. Both are gone from the mode menu, the panel, the source hook, the server (`POST /api/reference-tracks/mashup`, `services/mashup.ts`) and the translations.

### Fixed
- **ffmpeg can no longer leave an export, a mix or a normalization waiting forever** (in the spirit of upstream #1396 / #1343). The Studio server now runs ffmpeg and its audio helper scripts through one launcher (`services/run-tool.ts`): stdin closed and `-nostdin` (ffmpeg otherwise reads the console for its keys), a time limit of 10 minutes after which the process is killed with a clear message ("ffmpeg stopped after 600 s without finishing"), 1 minute for a cover picture. It covers the library export (FLAC/MP3 and its Python fallback), the track mix, the loudness normalization, the cover extraction, the loudness measure before a video and the audio fallback script. The video encode keeps no time limit (it can be cancelled) but gets the closed stdin too. In the engine: the MP3 ffmpeg fallback runs with `-nostdin` and stdin closed; Opus and AAC are encoded by the ffmpeg CLI (with a 120 s limit) instead of `torchaudio.save`, which needs torchcodec since torchaudio 2.9, and their failures are no longer hidden behind a soundfile error (#1396); the LoRA dataset preprocessing decodes a song with ffmpeg (5 min limit) when torchaudio cannot read it (#1343).
- **Switching or reloading the language model releases the old one first** (ports of upstream #1311 and #1349). A re-initialization (LM changed or reloaded from the Studio) loaded the new LM while the old one was still held, so both sat in memory during the load; the previous LM is now released first. The model path is checked before anything is released, so a wrong path keeps the loaded LM. With the nano-vLLM backend: `unload()` reports whether the engine was really torn down, and a re-initialization stops ("Failed to release the previously-loaded LM engine…") rather than build a second engine on one that could not be closed; the engine's `exit()` waits for a running generation, can be called twice, and unregisters its own exit hook; `reset()` takes the generation lock (now reentrant); a request on a closed engine fails with "nano-vLLM runtime is closed" instead of running on a released worker. The cached scoring copy of a nano-vLLM model is dropped with it.

## 2026-11-28

### Fixed
- **The LRC switch is shown in Simple mode too**, under the voice language and gender, where it sits in Custom mode. It was hidden in Simple mode while still applied, so nothing said whether synced lyrics would be made.
- **Synced lyrics (LRC) no longer fail on an instrumental.** With LRC on and Instrumental ticked, the lyric timing pass ran on lyrics with nothing to sing and the engine printed a long error ("quantile() input tensor must be non-empty"); the song itself was saved. In Custom mode, the LRC switch now shows off and cannot be turned on while Instrumental is ticked (the choice comes back when it is unticked). The Studio no longer asks for LRC without words to sing (lyrics made only of [tags] included), on the panel side and on the server side. The engine now answers "no lyrics to align" at once, without a DiT pass, for the lyric timing and for the lyric score (`lyric_timestamp.py`, `lyric_score.py`).

## 2026-11-27

### Changed
- **The four panels have rounded corners.** The left menu, the create panel, the workspace (song list) and the song details panel are now cards with 20 px corners, 10 px apart, on a darker ground (black in dark mode, light gray in light mode), each outlined by a faint hairline. The resize handles became those 10 px gaps: transparent at rest, a pink line on hover as before. The other pages (library, studio, search…) get the same rounded frame. Phones keep the full-width layout.
- **Finishing the panel design.** Soft fades replace the separator lines: above the Create button, under the song details title and under the workspace header (search box), each over the width of the cards. The top of the create panel (model, Simple / Custom, instrumental or the record button) stays in place while the panel scrolls, with the same fade below it. The record button shrinks to the size of the instrumental option, which now sits on its axis, so the header ends at the same height in both modes. Cards inside the panels get 14 px corners (12 before) to go with the 20 px panels.
- **The logo comes to life.** A bright trail draws the logo's wave, then the star lights up with a flash (no zoom: only the trail and the star move). In the left menu it plays when the Studio opens, again when the mouse passes over it, and in a loop while a generation runs; the old zoom on hover is gone. On the waiting screen shown while the engine starts or downloads its models, the logo, drawn large with sparks, replaces the spinner and loops. With "reduce motion" set in the system, the logo stays still (`components/AnimatedLogo.tsx`; same drawing as the tab icon, checked by a test).
- **A favorite style, used when the Style box is left empty.** In "My styles", a star makes a style the favorite (one at a time; it comes first in the list, on a light pink ground). An empty Style box no longer becomes "pop music" without a word: when the language model writes the description (Thinking or Enhance on, its caption step on, a text2music task), nothing is sent and the LM writes it freely (it used to start from "pop music"); otherwise the favorite style is used, and only without a favorite does "pop music" remain. The empty box says in grey which of the three will be used ("Empty: ★ Night synthwave will be used"). The song keeps the style it was really made with. Enhance is no longer sent when no language model is loaded, like Thinking.
- **"My styles": a long style is folded to two lines** again, with a "Show all" / "Show less" button. The fold was there but undone by a display class, so long LM descriptions filled the window.

### Removed
- `SUB_STYLES` and its `SubStyle` type in `data/genres.ts`: unused since the style chips draw from all the styles.

### Fixed
- **French lyrics written by the language model: the lost "n'" is put back.** The 5Hz LM sometimes writes a line break in place of the lone "n" before an elided word, so "elle ferait n'importe quoi" came out as "elle ferait" then "'importe quoi" on the next line (seen on Linux and Windows, in 3 Inspirations out of 9). The tokenizer is not at fault (checked: the " n" token decodes as " n"), and neither is the CUDA graph of the LM (the break also comes without it). When the lyrics are French, a line break followed by an apostrophe and a vowel or h, right after a letter, becomes " n'" again: a French lyric line never starts with "'importe" or "'est". A missing "n" before a vowel ("Les" / "éons" for "Les néons") cannot be told from a real line break and is left as it is. Applies to Inspiration, to the formatting of lyrics and to audio understanding (`acestep/lyrics_repair.py`).
- **Small-card mode: the lyric timestamp pass no longer runs the card out of memory.** The reserve left free on the card for the activations follows what the previous rounds measured. The pass that times the lyrics (auto-LRC, after each generation) keeps the attention weights of every layer, so it needs about twice the memory of a generation of the same length (0.65 against 0.32 GB for 2850 tokens); sized from the generation, it kept too many blocks on the card, PyTorch warned (`expandable_segments ... OOM`) and the card could run out of memory, after which the measured reserve was dropped for the rest of the session. The rounds that return attention weights are now measured apart: the first one uses the configured reserve, the next ones their own measurement.
- **Inspiration: the caption no longer names another singing language than the one chosen.** The language model writes the caption itself and often picks a singing language at random: with French chosen, 7 captions out of 13 said "sung in Finnish", "Czech", "Polish", "Norwegian", "Spanish" or "Portuguese". With the Style field empty that caption goes to the music model next to the chosen language, two orders that contradict each other. When a language is chosen, a language named for the singing ("sung in Polish", "a Czech vocal", "Spanish lyrics") is replaced by the chosen one; "Spanish guitar", "French horn" or "Latin percussion" stay as they are (`acestep/caption_language.py`). Without a chosen language the caption is unchanged.
- **Launchers: a variable given at launch now wins over `ACE-Step-1.5/.env`.** `run.sh` loaded the `.env` over the environment, so `ACESTEP_LM_CUDA_GRAPH=0 ./run.sh` was silently undone by a `ACESTEP_LM_CUDA_GRAPH=1` line in the `.env` (found while testing the language model without its CUDA graph). `run.sh` and `run.bat` now note the variables present at launch and keep their value when the `.env` defines them too; the terminal lists the values kept. This is also how the engine itself reads the `.env` (python-dotenv does not overwrite the environment). Values the launchers derive themselves (default model, small-card settings) keep their order: environment, then `.env`, then the hardware profile.
- **The vocal gender chosen in the panel no longer contradicts the style.** "Voice gender" added a last line "Female vocals" even when the style said "A clear, earnest male vocal enters" (seen with Inspiration captions), two orders that contradict each other. A lead vocal of the other gender named in the style ("male vocal", "male lead vocals", "a male, breathy voice") is now switched to the chosen one, and the "Male/Female vocals" line is only added when the style does not already name that gender for the vocals. Backing vocals, choirs and harmonies keep their gender, and words that are not about the voice ("male-dominated") are left alone (`utils/vocalGender.ts`).
- **No more "Health check failed" while the language model writes.** The language model decodes in the engine's event loop, so the engine answers no health probe for about 25 s and the terminal printed "[Pipeline] Health check failed: no response (1/12)" at the first missed probe, as if the engine had crashed. The engine was never restarted for it (that takes 120 s of silence). The first 30 s of silence are now quiet; after that a line says "Engine busy or unreachable for 30 s (no response, restart after 120 s)", then once a minute.
- **French "n'" repair and caption language: review fixes** (from the automated review of the upstream pull requests #1398 and #1399):
  - A quoted phrase that opens a lyric line ("Il dit" / "'au revoir'") is no longer turned into "n'au revoir'". Elisions later in the line still get their lost n back.
  - "A rap in Spanish" is now aligned with the chosen language.
  - "Spanish lead guitar" is no longer changed; "Spanish lead vocal" still is.
  - "Vocals are arranged in Japanese city pop style" is no longer changed: only a short list of words (are, entirely, mostly, sung, delivered…) may stand between the singing word and "in".
  - Second review round: a quotation opened later in the line ("pour entendre 'oui'") no longer stops the lost n from being put back; "Vocals are predominantly in Spanish" is now aligned (predominantly, largely, chiefly and solely join the word list).

## 2026-11-26

### Fixed
- **Engine: five fixes taken from upstream pull requests** that upstream has not merged (its main has had no commit since Aug 29, 2026; see the project note "Upstream Engine Pull Requests Review"):
  - **#1331** — "Flow-edit (morph from the source)" with the DiT offloaded to the CPU failed with a device mismatch: the condition for auto-LRC and scoring was prepared after the model had left the card. It now runs inside the model context (and inside `inference_mode`).
  - **#1302** — with the LM's thinking on, the language it detected replaced the one chosen (French, say). The detection now only fills a language left unset ("Auto" / unknown).
  - **#1319** — with a LoRA in use and the DiT offloaded, the LoRA device check moved the whole decoder to the card before each generation, defeating the offload. It is skipped in that case.
  - **#1283** (reference part) — the three 10 s slices of a reference audio were drawn without the seed, so Inspiration with the same seed varied. They now follow the generation's seed. (The LM part of that PR was already covered by our own seed fix.)
  - **#1321** — `acestep_v15_pipeline.py` used `logger` without importing it (a NameError when the CUDA capability probe fails).
  Tests: `upstream_ports_test.py`, plus new tests in `service_generate_flow_edit_test.py` and `io_audio_test.py`.
- **Engine, Windows: host RAM no longer grows with each generation when the DiT is offloaded** (upstream PR #1368, not merged there). Each generation ran on a new thread; on Windows, PyTorch allocates CPU memory with mimalloc, which abandons a thread's heap when the thread ends, so the DiT's CPU copy made at each offload was never reused (the PR measures +4 to 12 GB per generation with the XL DiT, until the engine crashed). That is the Studio's setup with the XL DiT on a card of 24 GB or less. Generations now run on a long-lived thread (`service_thread.py`), reused from one generation to the next; a second one starts only if the first is still busy (a generation past its timeout), so the timeout and the errors work as before, and the idle thread keeps nothing of the last generation. No change on Linux. Tests: `service_thread_test.py` and a timeout test in `generate_music_execute_test.py`.
- **Engine: a failed MP3 export no longer loses the song** (upstream PR #1313, not merged there). The MP3 is encoded with libsndfile first, then with ffmpeg; when both fail (an old libsndfile without MP3 and ffmpeg missing, blocked by Windows Smart App Control, or timed out), the WAV made for ffmpeg was deleted and the generation failed. That WAV is now kept next to where the MP3 should be (a unique name if one exists already) and returned instead: the song arrives as WAV, and the engine's status says so ("Generation Complete (WAV)"). The Studio names the file it downloads after the format the engine really wrote, so that WAV is saved as `.wav`, not `.mp3` (`gradio-audio-ext.ts`). Tests: new ones in `audio_utils_test.py` (they now simulate a libsndfile without MP3, which also fixes two MP3 tests that failed since the libsndfile encoder came in), `inference_export_degraded_test.py`, `gradio-audio-ext.test.ts`.

### Added
- **"My styles": save a style you like and use it again.** Two buttons in the header of the Style box: "Save this style" (bookmark) keeps the text of the box, and "My styles" opens a window with a search, the styles saved (name, text, how long ago), a click to put one back in the box, rename and delete. A song's details get a "Save" button next to "Copy", which keeps that song's style under its title. The styles are kept on the server, per user (table `saved_styles`, routes `/api/saved-styles`), so they survive a browser cleared or another computer; the same text saved twice is one style, moved back to the top. Unnamed, a style is named after its first 40 characters.

## 2026-11-23

### Added
- **"Sample" audio mode, built then greyed out again.** In listening tests the clip stayed intact and the lyrics written after "[Intro]" started after it, but the join stayed unnatural (what followed started like the beginning of a song), with 2 s and with 5 s of overlap. For the spirit of a clip, Crop then Inspiration (the cut part as the reference) does it more simply. The mode is greyed in the menu; its code is kept. What was built: A new song opens on a clip of another, kept as it is, like a signature. The song is loaded whole; the clip (3 to 30 s) is chosen on the waveform, then "Take this clip" has the server cut it (the crop route), saved as a new import "Title (sample 0:45–1:00)". The new song is generated after it: a repaint past the end of the clip (as Extend), starting 5 s before its end, as Extend (2 s was tried first: what followed started like the beginning of a song), and going 60 (default) or 90 s past it. It keeps the original's BPM, key, language and style (the new part must fall right after the clip), not its words nor its title: the Title field is emptied and the Lyrics field starts with "[Intro]", which takes the time of the clip (the engine spreads the lyrics over the whole length). Duration line "0:15 + 60 s = 1:15". Create is blocked until the clip is taken. One generation, the clip at the start; a clip in the middle would need two.
- **"Extend" audio mode** (Create tab, audio menu, Edit group; it was greyed out, and declared with a task `extend` that the engine does not have). It is a repaint that goes past the end of the source: the engine pads the source with silence and fills it (`padding_utils.py`), and the output length follows the padded source. The new part starts 5 s before the end (`EXTEND_OVERLAP`), so that it follows on from what is heard, and goes 15, 30 (default) or 60 s past it (buttons). The song keeps its lyrics (to which the user adds what the continuation sings, or [Outro]), its style, BPM, key and language, with the title "Title (extended)"; removing the source gives the fields back. The Duration line reads "2:59 + 30 s = 3:29"; Create waits until the source's length is known. The cover and repaint settings are not shown in this mode (`hideSettings`).
- **"Crop" audio mode** (Create tab, audio menu, Edit group; it was greyed out, and declared as a repaint, which it is not). The song is loaded whole; the part to keep is chosen on the waveform (the repaint region, at least 1 s), then "Crop to this part" has the server cut it (`POST /api/reference-tracks/crop`, `cropAudio`: ffmpeg `atrim`, or the engine's Python `trim`), saved as a new import "Title (0:30–1:15)", a FLAC without the original's tags, filed in the open workspace. That copy is the source of a cover with the original's lyrics, language, key, BPM and the copy's title; until it is cut, Create is blocked with a hint. Once the part is cut, the mode menu switches to Cover (the mode of what is loaded, whose settings are shown); choosing Crop again cuts that part in turn. In a listening test the cover sang only the lines of the excerpt with the whole song's lyrics in the field, for the first verse as for a chorus at 1:00. Strength 0.15 / fidelity 0.12, as for the other modes made from a copy. The Speed defaults' comment now gives the listening test (0.15 best, 0.4 artefacts).
- **"Speed" audio mode** (Create tab, audio menu, Edit group; it was greyed out). Buttons ×0.75, ×0.9, ×1.1, ×1.25 (default), ×1.5 and a "Keep the pitch" box (ticked by default). The server makes the copy (`POST /api/reference-tracks/speed`, `speedAudio`: ffmpeg `atempo` when the pitch is kept, else a record-like resampling `aresample=48000,asetrate=48000×factor,aresample=48000`; the engine's Python without ffmpeg, `stretch` or the new `vinyl`), saved as a new import "Title (×1,25)", a FLAC without the original's tags, filed in the open workspace. That copy is the source of a cover, which so takes the new tempo: lyrics, language, time signature and title as for Reverse ("Title (×1,25)"), the BPM multiplied by the factor, the key kept, or back to Auto when the pitch follows the speed. Another factor, or the box changed, with a copy loaded, makes a new copy from the original. Strength 0.15 / fidelity 0.12, as for Cover, until a listening test. The reverse route and this one share `importProcessedCopy`. Checked for real on a 440 Hz tone at ×1.25: 3.2 s for 4 s, still 440 Hz with the pitch kept, 550 Hz without, with ffmpeg and with Python.
- **"Reverse" audio mode** (Create tab, audio menu, Edit group; it was listed but greyed out). The audio loaded as the source is played backwards by the server (`POST /api/reference-tracks/reverse`: ffmpeg `areverse`, or the engine's Python when ffmpeg cannot run) and saved as a new import, "Title (reversed)", a FLAC without the original's tags (its lyrics and title described the song the right way round; the embedded picture is kept as the cover). That copy becomes the source of a cover, which takes the lyrics, language, key, time signature and BPM of the original song. Switching to Reverse with an audio already loaded reverses that one; an import that is already a reversed copy is loaded as it is. Cover strength 0.15 and fidelity 0.12, as for Cover: in a listening test the lyrics were sung at 0.15 and three quarters of them were lost at 0.4. Only audio files of the Studio can be reversed (`local-audio.ts` refuses another site or a path leaving the audio folder). Tests in `audio-transcode.test.ts`, `local-audio.test.ts` and `coverPrefill.panel.test.tsx`.

### Fixed
- **Style suggestions really at random, from all the styles.** The six style chips came from the 105 main genres only, shuffled with `sort(() => Math.random() - 0.5)`, which is not a fair shuffle: with the alphabetical list, the first styles (16-bit, 2-step, acid house…) came back far more often (measured: up to 2.8 times the expected rate, the last styles 0.7 times). They are now drawn with a fair Fisher–Yates draw (`utils/pickRandom.ts`) from all 939 styles of `all_style.txt`.
- **Workspaces and playlists in alphabetical order** in the library, and so in the Studio's workspace picker and the "add to" windows, instead of the order they were created. Accents and case are ignored, numbers sort naturally ("Démo 2" before "Démo 10"). (`utils/sortByName.ts`.)
- **Repaint: the section redone is sung again.** "Repaint a section" kept the Lyrics field as it was, often empty after loading an audio: the engine sings the part redone from the lyrics of the whole song, so the section came back without vocals. Like Extend (the same engine task), the mode now takes the song's lyrics, style, BPM, key, language and title (an analysed import: its analysis); the lines of the section can be changed in place. Removing the source gives the fields back.
- **An import made in the Create panel goes into the workspace open.** A reversed copy, or an audio uploaded in the panel, landed in "My workspace" whatever workspace was open. The panel now hands the new import to the app (`onImportCreated`), which files it in the open workspace (as `upload_<id>`) and only then refreshes the lists, so it does not flash in "My workspace". With no workspace open, nothing changes.
- **Cover and Reverse: the title too.** A cover now fills the Title field with the original song's title (an import: its file name), Reverse with "Title (reversed)", the name of the reversed copy. Removing the source gives the previous title back, like the other fields, unless it was changed since.
- **Cover: the song's words come along.** "Cover" on a song only loaded its audio: the lyrics field kept whatever was in it, so the cover was sung on other words or none. It now also takes the source's lyrics, BPM, key, time signature and language (from the song, else its generation parameters; an "[Instrumental]" song stays instrumental); the style is left to the user. Fields the source does not have are left as they are. This works however the source is loaded in Cover mode: the song's Cover action, the library window, a song dropped on the source field (the song is found by its audio), or a switch to Cover with an audio already loaded in another mode such as Inspiration. An imported audio that was analysed gives its lyrics, BPM, key, time signature and language the same way (its Cover action now opens a real cover). Removing the source puts back the fields the cover filled in, as they were before, unless they were changed since. The new song keeps these lyrics, so its karaoke follows. (`coverPrefill.ts`, tests `coverPrefill.test.ts` and `coverPrefill.panel.test.tsx`.)
- Cover, repaint, lego and extract with a source loaded: the Duration slider is replaced by "The source song's length (m:ss)". The engine gives these tasks the length of the source whatever the slider says, so it only misled. The BPM slider says the tempo follows the source.
- **The same seed now gives the same song.** In single-song generation (batch 1, the usual case) the 5Hz LM drew its metadata, caption rewrite and audio codes from unseeded random generators: only batch mode applied the seeds, per item and in Phase 2 only (`generate_with_stop_condition`, "TODO: not used yet"). So reusing a seed gave other codes, hence another song. Measured on an RTX 5060 before the fix: two runs at the same seed, caption and settings gave a spectral correlation of 0.82 between the two tracks. The song's seed now seeds the sampling before Phase 1 and, for a single song, again before Phase 2, so the codes do not depend on how long Phase 1 ran. A negative seed still means random. Test `acestep/llm_seed_test.py` fails without the fix.

### Changed
- Create panel, code only: the library window (imports and created songs, to listen to and use as reference or source) moved out of `CreatePanel.tsx` into `AudioLibraryModal.tsx`, unchanged on screen. Its playback state now lives in the window, so it is reset each time the window opens; the panel keeps the imports list and what happens to the audio chosen. `CreatePanel.tsx` goes from 3,553 to about 3,200 lines. Tests `AudioLibraryModal.test.tsx`, and a panel test that picks a song through the window.
- Create panel, code only: the audio field (reference and source audio, mode menu, the library window's data, upload, drag and drop, what a cover takes from its source) moved into the hook `useAudioSource.ts`; the audio-mode table into `audioModes.ts` (AudioModeHeader and AudioPlayerPanel imported it from CreatePanel, which imported them: a cycle), the key and time-signature lists into `musicalOptions.ts`. Unchanged on screen. Dead code removed on the way: the old audio-URL field (`tempAudioUrl`, `applyAudioUrl`), `dragKind` (set, never read), a drag handler never attached, `modelSwitchProgress`, `previousModelRef` and 14 unused imports. `CreatePanel.tsx`: 3,205 to 2,596 lines.
- 5Hz LM, audio-code phase (CUDA graph steps, NVIDIA): the output layer is computed only on the tokens that phase can sample, the audio codes and the end token, read at run time from the constrained processor's own mask (64,001 of 217,204 rows on the current LMs). The other tokens were set to -inf before sampling anyway, so the sampled tokens keep the same scores, up to the rounding of the product. On the 1.7B this layer is about a quarter of the weights read per token. The rows are copied once per generation (about 0.26 GB on the card while the LM runs). The check step of the graph compares those rows only. `ACESTEP_LM_HEAD_ROWS=0` computes the whole layer as before. The usual (non-graph) steps are unchanged. Measured on an RTX 5060 (XL turbo + LM 1.7B, 120 s, 3 runs): model step in this phase 16.9 to 15.4 ms per token, Phase 2 11.1 to 10.2 s, a whole song 25.9 to 24.9 s. Because of the rounding, a seed gives another song than before this change (a close call between two codes can go the other way), but the same song every time.

## 2026-11-22

### Added
- **Pause a LoRA / LoKr training after the current epoch** (Train tab, "Pause after this epoch" next to Stop; idea from the fork Martinezjpo-git/ace-step-studio, rewritten here). The Studio creates the file named by `ACESTEP_TRAINING_PAUSE_FILE`; the training loops (`trainer_fixed.py` and the basic loop) look for it once per epoch, after the epoch's last optimiser step, save a checkpoint even off the save schedule and exit (`acestep/training_v2/pause_request.py`). The run is then "paused": its checkpoint goes into "Resume from" and the start button reads "Resume training". A pause asked during the last epoch simply lets the run finish. Stop still stops at once, without a checkpoint.

### Changed
- Train tab: on cards under 12 GB (below 11.5 GiB as torch reports it, so a 12 GB card is left out), the small-card mode is ticked to start with, like the preset for the card is chosen; it stays as the user sets it once a field is touched.
- The checkpoint line now gives the folder (`[OK] Checkpoint saved at epoch 10: lora_output/checkpoints/…`), and the Train tab reads the last checkpoint from it: it was missing for LoKr runs and for Windows paths (`\`).

## 2026-11-21

### Fixed
- Studio page: songs deleted while a named workspace was shown in its list stayed there until the page was reloaded (the workspace's songs are a copy fetched when it is picked). They now leave the list as soon as they are deleted (`StudioPage.tsx`, test `studioDeleteRefresh.test.tsx`, fails without the fix).

## 2026-11-19

### Added
- **Word-by-word karaoke** in the Video Studio ("Word by word, on the voice", on by default in karaoke): each word lights up when it is sung, over about its own length, instead of the line being lit evenly. The word times come from Whisper: an import uses the words its analysis kept; another song is heard once (about half a minute, not while a LoRA training runs) and its words are kept next to the audio (`<audio>.words.json`) for the next videos. Inside a line, words not heard (or heard outside the line) are placed between their neighbours; a line with no word heard keeps the even split (`services/word-timing.ts`, `services/video-words.ts`, tests; checked on frames rendered by ffmpeg). The render log says where the words came from (`words: 412 from whisper in 31.0 s`).

### Changed
- README: the introduction says where this fork stands now that timoncool's 2.0 is a rewrite on another stack (Tauri, Rust, acestep.cpp, no Python), and lists what this fork is about; Demucs is no longer described as Linux only.

## 2026-11-18

### Added
- **Imported audio in playlists and workspaces.** The "Add to playlist" / "Add to workspace" actions of an import did nothing. An import can now be filed like a created song: it shows in the playlist page (with its cover, lyrics and timed lyrics) and, in a workspace, moves out of "My workspace" like the songs do. Imports have their own table, `playlist_tracks` (the songs' table only takes created songs), sharing the playlist's order; deleting the import removes it from its playlists. In a public playlist, imports are shown only to their owner (tests).
- Audio analysis window (when you import or record an audio): the **lyrics** heard by Whisper and the **style** can be corrected in the window before "Apply the checked fields": wrong words, [Verse] / [Chorus] tags, a passage to leave out. Correcting a text ticks its box; "Undo my changes" brings back what was heard. For an imported audio, the corrected lyrics are also kept with the import: its analysis takes the corrected text, and its synchronised lyrics (used by its video and the player) are timed again from the words Whisper heard (`withCorrectedLyrics`, `POST /api/audio-analysis/lyrics`). The analysis now keeps those words, so no second Whisper run is needed; an import analysed before this change gets them from one more Whisper run (about half a minute). When too few of the corrected words were heard, the text is kept and the previous timing stays (tests).

### Fixed
- A song made while a workspace was open went to "My workspace" (the default view) instead of the open workspace. The interface now sends the workspace open at the click with the generation, the server files the finished songs in it (`services/workspace-file.ts`, only the user's own workspaces), and the card of the song being made shows in that workspace (tests).

## 2026-11-17

### Added
- **Merge Base+Turbo 30%** (2B) in the model menu, with its download from Hugging Face (`Sion971/ACE-Step-v1.5-2B-Base-Turbo-0.3-Merge`): 70 % 2B Base + 30 % 2B Turbo, bf16, 4.8 GB, made with the maintainer's merge script. It follows the lyrics where the 2B Base does not; 24 steps, guidance 3-5, shift 1, ADG. On an RTX 5060, 30.6 s of DiT for 225 s of music (2B Turbo 8 steps: 5.4 s). The engine gives it its 2B Base code.

### Fixed
- A song started right after choosing another model in the Create tab failed with "Model not fully initialized" (seen twice in a row: with the 2B Base, then with a merge). The model is reloaded inside the running engine, so the engine kept answering and the Studio sent the song before the new model was ready. Generations now wait for the model change to finish, up to 5 minutes (`services/model-switch.ts`, 4 tests).
- While a song waited for the model, its card showed "Ожидание загрузки модели..." in Russian, a label left from the upstream project. It now shows the translated "Loading the model..." (`modelLoading`), as when the engine itself is still starting (test).

## 2026-11-16

### Added
- **XL Merge Base+Turbo 30%** in the model menu, with its download: the community merge of Astral01 (70 % XL Base, 30 % XL Turbo, bf16, 10 GB in 4 shards, from `Astral01/Ace-Step_v1.5_XL_Base_Turbo_0.3_Merge`). Only its safetensors folder is fetched (the repository also holds a GGUF copy), into a hidden staging folder, then moved to `checkpoints/acestep-v15-xl-merge-base-turbo30` (`downloadPlan`, tests). A folder already installed under that name is found as before and now shows as a known model. The engine gives it its own XL Base code (`_CHECKPOINT_TO_VARIANT`): the code shipped with the weights imports a file the folder lacks. Shown for cards of 8 GB and more; tested on an RTX 5060 8 GB in small-card mode, 24 steps, guidance 3, shift 1.

### Fixed
- An imported audio could not be made into a video: the video buttons of its row (and of its "…" menu) did nothing. They open the Video Studio with the import, its cover and its timed lyrics (`SongList.uploadVideo.test.tsx`).
- Downloading a model in several shards renamed the first shard to `model.safetensors`, which broke the model (its index names every shard). The rename is now only done for a model in a single file.

## 2026-11-13 (imported covers)

### Fixed
- Video Studio: a song renamed in the Create tab kept its old title in the Video Studio until the page was reloaded (the window kept the title it had read the first time it opened that song). It now takes the song's current title each time it opens and when the song is renamed; the app also passes the rename to the window (`VideoGeneratorModal.test.tsx`).

### Added
- Imported audio: the picture embedded in the file (the cover of an MP3's ID3 tag, of an M4A or a FLAC) becomes the import's cover, shown in the library, the player and the Video Studio. ffmpeg takes it out at import (`services/audio-cover.ts`, tests on real files); a real video track (an imported MP4 clip) gives no cover. Imports made before are looked at once, in the background, the next time the library is loaded (they show their cover after a refresh). New column `reference_tracks.cover_key` ('' = looked, none found).
- Imported audio: the cover window ("Upload or make a cover (AI)", also from the Video Studio) now saves to the import (`POST /api/reference-tracks/:id/cover`); it went to the songs and failed for an import.

### Fixed
- Video Studio: with the waveform, a next lyric line on two lines ran over the waveform (seen in 1:1). The lines are placed from an estimate of how libass will wrap them, and move up just enough to stay above the waveform; the 1:1 cover is a little smaller and higher to leave them room. In 16:9 the next line also touched the waveform, and now sits above it.

## 2026-11-13 (Video Studio rebuilt)

### Changed
- **Video Studio rebuilt around the quick video.** The window now does one thing: the song's cover and its synchronised lyrics made into an MP4 by ffmpeg on the server, in a few tens of seconds (a 246 s song in 9:16 with waveform and karaoke: 26 s on an RTX 5060 with NVENC). Choices: the cover (the song's, an image from disk, or a new AI cover through the cover window, saved to the song), the format (16:9, 9:16, 1:1), the background (blurred cover + cover, or the cover alone full frame), title and artist (editable, or none), the lyrics (none, line by line, karaoke with its colour, the next line under it, an offset of ±5 s when they are early or late all through the song), slow zoom, waveform, and the sound. The preview is the still the video uses, with the first lyric lines and the waveform drawn over it at the sizes ffmpeg uses.
- **Sound for YouTube and social media.** By default the sound is levelled to −14 LUFS, peaks under −1 dBTP: measured first (loudnorm, audio only, a few seconds), then one gain for the whole song, its dynamics kept. It can also be left as it is, or mastered with a preset of the Mastering window (light, warm, bright, punchy) and then levelled. The video is encoded as YouTube recommends: H.264 High with B-frames, a keyframe every 2 s, BT.709 colours, AAC 256 kb/s at 48 kHz, index at the start of the file. The server log line gives the measured loudness (`loudness -8.7 -> -14 LUFS`).
- Making a video can be cancelled; closing the window stops ffmpeg on the server.

### Fixed (after the first test)
- Video Studio: in 1:1 the preview took the width of the settings column, which shrank to a narrow strip. The preview is now sized from the free space (a size container), so the column keeps its width in every format.
- Video Studio: the cover had two ways in ("Upload an image" in the window, and "Upload" in the cover window). A single button, "Upload or make a cover (AI)", opens the cover window, which saves the image to the song; the preview follows.
- Video Studio, 1:1: the cover is a little smaller and higher, so a lyric line on two lines no longer comes close to the artist. The lyrics in the preview are now drawn at the size libass uses (they looked bigger than in the video).

### Removed
- The frame-by-frame render of the Video Studio (canvas in the browser, frames sent to the server, `/api/render-video/start`, `/frames`, `/finish`), its visualiser presets, effects (shake, glitch, VHS, pixelate…), free text layers, background images and videos, the Pexels search and its API key, the `/api/proxy/image`, `/api/proxy/video` and `/api/pexels/*` routes, ffmpeg.wasm (`@ffmpeg/core`, `@ffmpeg/ffmpeg`, `@ffmpeg/util`), and 49 translation keys only they used. It was slow (several minutes for a song) and heavy; anything more elaborate than cover + lyrics is better done in a video editor, from this video or from the song's audio.

### Fixed
- Quick video: the waveform was dark on a bright cover. ffmpeg's `showwaves` scales its colour by the number of samples drawn on each pixel (`draw=scale`), so the white came out grey and darkened the picture; it is now drawn at full intensity (`draw=full`) at 60 % opacity.
- Quick video: when the sung line and the next line both wrapped on two lines (long lines in 9:16), libass stacked them itself and the next line went above the sung one. Both are now pinned: the sung line grows upwards from a fixed baseline, the next line grows downwards just under it.

## 2026-11-13

### Added
- Video Studio: "Quick video: cover + lyrics". The browser draws one still picture (the cover blurred behind and sharp in front, the title and the artist of the text layers, in the chosen format) and the server loops it under the song with ffmpeg, the synchronised lyrics burnt in as subtitles (libass), line by line or in karaoke with the next line under it; optional slow zoom and waveform. No effect and no frame drawn in the browser: on the build machine (2 processor cores, libx264, no NVENC) a 4-minute song in 1080p took 55 s, against several minutes for the full render; NVENC is used when the card has it. `POST /api/render-video/simple`; subtitles in `server/src/services/simple-video.ts` (tests, and a route test that runs ffmpeg when it is installed). When ffmpeg has no libass the video is made without the lyrics and the window says so.
- Song side panel: "Realign the lyrics (Whisper)". The synchronised lyrics (LRC) the engine makes come from the model's attention and are often wrong at the start of a song: the first lines of a verse all at 00:00.00 (in a video they stayed frozen on the wrong lines until the first real time, 44 s in one song), or the first sung line placed in the middle of an instrumental intro (the karaoke started too early, by a different amount each time). The button has Whisper listen to the song (in the language saved with it) and gives each written line the time of its first word heard; the written lyrics are not changed, lines Whisper did not hear get a time between their neighbours, and a repeated chorus gets the time of each pass. When Whisper recognises less than a quarter of the words, the LRC is left as it was. The player and the Video Studio use the new times. Server: `POST /api/songs/:id/realign-lyrics` (refused while a LoRA training runs); alignment in `services/lyrics-align.ts` (tests).
- Imported audio: the analysis now keeps the lyrics Whisper heard with their times as synchronised lyrics (LRC), so a video made straight from an import shows its lyrics (the Video Studio found no LRC, even with the lyrics switch on: an import has none from the engine). Audio imported and analysed before this change needs a new analysis ("Analyse" button) to get it.

### Changed
- Quick video: about 3 to 4 times less filter work. The still is read once a second and repeated by ffmpeg, in YUV from the start, where it was read and converted from the JPEG for every frame (with RGBA blending for the waveform). On the build machine the filters of 60 s of 9:16 video with waveform and karaoke went from 19.7 s to 5.5 s; on the tested RTX machine a 246 s song took 55.7 s (waveform) and 68.7 s (waveform and karaoke) before the change.
- Quick video: new choice of background, "Blurred cover + cover" (as before) or "Full cover" (the cover alone, sharp, filling the frame, the title at the top on a light shade), and a "Title and artist" switch to leave the text off the picture.

### Fixed
- Quick video: a long title was cut with an ellipsis ("Jésus, Tu es mon Roc (Psa…"). It now gets a smaller font (down to 75 %), then two balanced lines, and is cut only if two lines are still not enough (`fitTitle`, tests).

## 2026-11-02 to 2026-11-11

### Added
- Create tab: the steps and guidance set by hand are remembered for each model (in the browser) and come back the next time that model is chosen, even after a restart: a Base/Turbo merge can stay at 24 steps and guidance 3 while the Turbo keeps its 8 steps. Without a remembered value the model's defaults apply as before; "reuse the settings" of a song still restores that song's own values.
- LoRA / LoKr strength in small-card mode: the slider and its number box are greyed out while a generation runs (a change only applied at the next diffusion step, so one track mixed two strengths), with a hint saying why.
- Server terminal: three lines follow a strength change, `[LoRA] strength set to X` (server), `adapter '...': strength set to X` (engine) and `applied at strength X` (each generation).
- Windows: when the engine cannot start with `spawn UNKNOWN`, the server now says that Smart App Control (or another code-integrity policy) is probably blocking the unsigned Python of the folder, and prints the Defender exclusion command with the folder's path (`TROUBLESHOOTING.md` §64, README troubleshooting table). On the tested machine the exclusion let the Studio start with Smart App Control still on, after a restart too.
- README: section "Small-card mode: testers wanted" with the measured figures, and an issue form for small-card reports (`.github/ISSUE_TEMPLATE/small-card-report.yml`).

### Changed
- The XL bf16 models (`acestep-v15-xl-turbo-bf16`, `acestep-v15-xl-base-bf16`) now run the engine's own model code, like the official XL folders. They ran the code shipped with the weights, which silently ignored DCW, the extra samplers and schedules, retake and stopping a generation. On the first load the engine logs `Model code mismatch detected ... Auto-syncing` and replaces the `.py` files of the model folder. On the XL Turbo, DCW is now really applied (it was ticked but had no effect).

### Fixed
- Synchronised lyrics (auto-LRC) in small-card mode with the engine's model code: they failed after every generation with `Expected all tensors to be on the same device`. The lyric alignment stops after the 8 layers it needs, and that block kept its result on the card while the decoder's output norm ran on the processor; the block that ends the alignment now hands its result back. The XL bf16 folders, which ran their own code, were not affected; the official 2B models probably were.
- Create tab: after a restart, the shift and the DCW switch came back with the values of the last model used (the saved settings were reloaded after the model had set its own), so the XL Turbo could start with shift 1 and no DCW after a session on a Base model or a merge, which gave artifacts. Shift and DCW now always follow the model, like the steps and the guidance; the sampler and the scheduler are kept, except on a Turbo (Euler with the linear schedule only).
- Create tab: a Lyrics box holding only invisible characters (zero-width space, byte order mark, soft hyphen) now counts as empty, so the song description is expanded and the hint "lyrics are already written" no longer shows over an empty-looking box.
- `.gitignore`: renamed training outputs (`lora_output*/`, `lora_test_*/`) and the local cleanup script are ignored.

## 2026-10-30

### Added
- Changing the LoRA/LoKr strength (or switching or removing the adapter) while a generation runs in small-card mode no longer crashes the engine with a CUDA illegal memory access: the card is now given back at the start of the next step, on the thread that computes, instead of from the slider's thread in the middle of a step.
- LoKr adapters now load in the small-card (stream) generation mode instead of failing with "LoKr adapters are not supported in small-card mode": the change `scale * kron(w1, w2)` is rebuilt on the card as each block arrives, like a LoRA's, and modules that were never trained (zero change) are skipped. Checked on the CPU against what LyCORIS computes in its forward pass, then on an RTX 5060 with XL Turbo (256 targets in 32 blocks, the generation time unchanged).
- Block-streamed training now works with LoKr as well as LoRA: the checkbox is no longer greyed out for LoKr, the server passes `--stream-blocks --stream-prefetch`, and the trainer no longer refuses it. The LoKr adapters (LyCORIS, held in `decoder._lycoris_net` outside the blocks) go to the card with the other small parts while the frozen weights stay in RAM; a CPU test checks that losses and gradients equal a normal run. Run on an RTX 5060 with XL Turbo: 2.18 GiB peak, about 93 to 103 s per epoch.
- When the model runs out of memory while loading without block streaming (XL on an 8 GB card with the small-card box unticked), the error now says to tick "Small-card mode (weights by blocks)" (or add --stream-blocks --stream-prefetch) instead of advising a smaller batch or rank, which cannot help at that point.
- The tensors-versus-model check now runs before the weights are loaded, from the hidden_size in the model's config.json (2048 for 2B, 2560 for XL), so a wrong pair stops at once instead of after a long load or an out-of-memory; the check on the loaded model stays as a fallback.
- Training now warns ("The tensors in ... carry no model mark") when the tensors were made before the model mark existed, instead of staying silent; `python -m acestep.training_v2.dataset_check <folder> --family 2b|xl` marks such a folder by hand so that the check applies to it.
- The preprocessing writes the decoder's hidden size (2048 for 2B, 2560 for XL) and the model name into each tensor file's metadata, and the trainer stops with a clear message when the tensors come from the other architecture (tensors made earlier carry no mention and are accepted as before). Replaces the width check removed on 2026-10-31, which compared the wrong quantity.
- The training summary shows the loss as epoch averages (first -> last epoch), matching the journal and the checkpoint names, instead of the first and last single steps; the best single step is labelled "Best step loss".
- The summary printed at the end of a training no longer says "Epochs 0 / N": the final "complete" update (epoch 0) no longer resets the epoch counter.
- Documentation of the block-streamed LoRA training: `TROUBLESHOOTING.md` §63 (principle, measurements on RTX 5060 and GTX 1050, pre-Ampere attention, engine during training) and the README (feature list and LoRA Training section).
- The failure lines of the training log ("[FAIL]", out of memory, the trainer's own "Error:" messages, tracebacks) are shown in red in the journal, and the separate red error box, which repeated the end of the log, is removed.
- The error box of the training page now shows a whole message (it was cut after a few lines in a box of 96 px, in a small font).
- Small-card mode in the training page now also prefetches the next block (`--stream-prefetch`): measured on an RTX 5060 with Turbo 2B, an epoch takes 24-26 s instead of 35-37 s (normal mode: 22 s) for 0.13 GB more VRAM (1.26 GiB peak).
- `--stream-prefetch` (with `--stream-blocks`): the next block's weights are copied to the card on a side stream while the current block computes, in both the forward pass and the recomputation of the backward pass (off by default; costs one more block of VRAM).
- Block-streamed training on cards older than Ampere (GTX 10xx, 2 GB): the attention is computed in slices of queries (same results, tested), because those cards have no bf16 attention kernel and the plain one builds a table of about 400 MiB per layer for 200 s of music, which ran the 2 GB card out of memory at the first step. `ACESTEP_CHUNKED_ATTENTION=on|off` overrides the automatic choice.
- The refusal sent while a training runs is now shown in the interface language, without the "409:" prefix.
- The "Generation failed" message now adds the reason when the server refused the request (for example "a LoRA training is running"), instead of the bare "Generation failed".
- While a LoRA training runs, the Studio now refuses the requests that would use the card: generation, model switch, "create sample" and "format" (answer 409 with the reason, shown on screen). With "Free VRAM during training" unchecked the engine stays alive, and a generation started during the training took 5.1 GB of the 7.5 GB card and made the training fail with "CUDA out of memory" before its first step.
- LoRA training page: the model of the training is now the one the engine has loaded. The "Variant" list is replaced by a sentence ("Model used for training: acestep-v15-xl-turbo-bf16") with a reminder that another model has to be loaded in the Create tab first and the preprocessing run again, since the tensors belong to one model. The folder name of the loaded model is passed to the trainer as it is. The list only comes back while the engine has not answered yet.
- LoRA training page: "Small-card mode (weights by blocks)" checkbox, under the memory options. It adds `--stream-blocks` to the training command (LoRA only; greyed out for LoKr): the weights of the model stay in RAM and go to the card one block at a time, so a LoRA trains in about 1 to 2 GB of VRAM, the XL model included, about 1.6 times slower. Measured on an RTX 5060: Turbo 2B 1.1 GiB at 36 s per epoch (5.4 GiB at 22 s without), XL 4B 1.8 GiB at 89 s per epoch. Off by default.
- LoRA training: the XL variants (`xl_turbo`, `xl_base`, `xl_sft`) now also find the model folders downloaded in bf16 (`acestep-v15-xl-turbo-bf16`...). Until now the trainer's path check did not know the XL names at all (`--model-variant xl_turbo` was refused as "Model directory not found" unless a folder had exactly that name) and looked for the folder without the suffix.
- LoRA training, block streaming (experimental): new option `--stream-blocks` of the Side-Step trainer (LoRA only, one GPU). The frozen weights of the model stay in RAM and each transformer block is copied to the card just before it runs (twice per step: forward, then the recomputation of the backward pass), so the card only holds one block, the LoRA matrices and the activations. Meant for training on small cards (and, next, the XL model on 8 GB); slower than the normal mode, the speed depends on the PCIe link. Off by default, the normal path is unchanged. Unit test: `python3 -m acestep.training_v2.block_stream_test` (CPU, same gradients as a normal run).

### Fixed
- Small-card mode with a LoRA: a generation could stop with `IndexError: list index out of range` (first generation after loading a LoRA on the XL model, in `small_gpu_stream`): the block pool was marked ready while its two transfer slots did not exist. The pool now notices it, writes a warning with its state to the terminal and builds the slots again. The root cause is not identified yet; the warning will say if it happens again.
- LoRA training page: the mouse wheel now scrolls over the empty side bands too. In a maximised window the scrolling box was only as wide as the centred column (max-w-6xl), so the wheel did nothing on the black bands on each side; the scrolling box now spans the whole width and the column is centred inside it.
- LoRA training, dataset list: the header row of the sample table is now opaque and stuck on each header cell (it was a see-through sticky row: the first sample showed through it and overlapped the titles, and Firefox could stop scrolling the page in a maximised window).
- LoRA training, error messages: the helper that builds the error text for the training routes called itself when the engine was not simply stopped (endless recursion, then a `RangeError`), so the real cause never reached the screen. It now returns the engine's own message.
- LoRA training, dataset editor: the "Time Sig" list now reads "2/4, 3/4, 4/4, 6/8" like the Create tab instead of the bare numbers 2, 3, 4, 6 (display only: the stored value stays the number the engine uses; it knows no 9/8 or 12/8).
- Server terminal: the message filters of `sitecustomize.py` were never loaded on Ubuntu, Debian and Linux Mint, where Python's own `/usr/lib/python3.x/sitecustomize.py` comes before the environment's `site-packages` (the harmless torchao / diffusers / transformers messages and the DEBUG lines were still printed). The file is now `studio_log_filters.py`, loaded by a `studio_log_filters.pth` that Python always runs. `install.sh` / `install.bat` deploy both, and `run.sh` redeploys them at every start through `deploy-log-filters.sh` (an earlier install or a change of the file is picked up without reinstalling). Windows: `install.bat` updated, not tested.

## 2026-10-29

### Fixed
- LoRA training, export: a LoRA exported with a plain name (no slash), or with no name, now goes into `ACE-Step-1.5/lora_output`, the only folder the LoRA menu lists. It used to be written next to the training folder (`./lora_output_lot1`) or in the ACE-Step folder, so it never showed up in the menu. A path with a slash is still taken as typed, and the message after the export now says when the copy is not in the menu.
- LoRA training, dataset builder: "Apply the settings" now confirms right under the button ("Settings applied (tag: ...)") instead of in the "Load an existing dataset" box, and the summary line under "Scan the folder" shows the tag that was just applied (it kept showing "Custom Tag: (none)", which looked as if the button did nothing).

## 2026-10-28

### Added
- Server terminal: the `[Generate]` line now ends with the LoRA in use and its scale (`lora=my_lora_dataset-lora@0.5`, `lora=... (switched off)` or `lora=none`), so a comparison between two scales can be checked in the log and not only on screen.

### Fixed
- LoRA training, dataset builder: the tag position now starts on "At the start" (it was "Replace the description": the tag then took the place of the whole description in the training text) and "Entirely instrumental" starts unchecked (songs with vocals were recorded as instrumentals).
- LoRA training, dataset builder: "Save the dataset" first sends the tag, its position and the "instrumental" box to the engine. A position changed on screen after the last click on "Apply the settings" used to be saved as the old one.
- LoRA training: the "Warmup steps" label no longer sits under the scheduler list.

## 2026-10-22

### Documentation
- README: the requirements now say that cards from 2 GB work (stream mode), with a new section "Which graphics card?" (what the installer chooses from 2 GB to more than 8 GB, the normal / stream choice for 4 to 8 GB cards, measured times), the `--mode` flag, and the small-GPU troubleshooting rows brought up to date.

### Added
- Linux: a second entry in the applications menu, "ACE-Step Studio (avec terminal)", opens the Studio in a terminal window that shows the server logs, without typing `./run.sh`. The usual shortcut still shows only the web page. `./create-shortcut.sh` creates it (and `--remove` removes it); re-run it on an existing install to get it.
- Windows: the desktop and Start menu shortcut now shows only the web page, like the Linux launcher: no console window. It runs `launch-studio.vbs` (through `wscript.exe`), which starts `run.bat --quit-on-close` hidden and writes the server logs to `logs\studio-last-run.log`; if the Studio stops with an error, a message appears and the log opens in Notepad. Closing the page still stops the Studio. `run.bat` run by hand still shows the console. Re-run `create-shortcut.bat` on an existing install to update the shortcut.
- `install.sh` on Arch Linux (Arch, Manjaro, EndeavourOS): FFmpeg and libsndfile come from `pacman` when `apt` is not there, Node.js 22 LTS (`nodejs-lts-jod`) is installed with `pacman` if missing, `base-devel` (gcc, needed by Triton) is installed if there is no C compiler, and the Python 3.11 of the MIDI environment comes from `uv` instead of the deadsnakes PPA (which also covers Debian-family systems where `add-apt-repository` is absent). Tested in an Arch container (`distrobox`) on an RTX 5060: same generation times as on Linux Mint (XL Turbo, stream mode, 29 s: DiT 5.8 / 4.8 s on Mint, 6.3 / 5.1 s on Arch).
- Server terminal: one line per generation with what is really sent to the engine (`[Generate] vocal_language=fr, duration=225 s, bpm=90, lyrics=31 lines, task=text2music, steps=8`), to tell at a glance whether a wrong language or length comes from the request or from the engine.
- LoRA catalog: the rap LoRA for the XL models (RyanOnTheInside, `rap-acestep1.5-xl-v1`) is a candidate: `npx tsx src/scripts/verify-lora-catalog.ts --promote` pins it (commit, checksum, size) and moves it into the catalog.
- Duration on "auto" with lyrics: without the language model the engine used a fixed 120 s, and long lyrics did not fit (words were skipped). The server now estimates the length from the lyrics (sung lines, long lines, echoes in parentheses, intro / outro / solo sections, tempo when one is set), between 60 s and 300 s (the engine's limit if lower), rounded to 5 s. A line lasts a number of bars (1.25 + one per 8 words, between 1.75 and 3) and a bar lasts 240 / bpm seconds (100 bpm when none is set); calibrated on a 3:59 song of 30 lines at 90 bpm (estimate: 4:05). Log line `[Duration] auto: N s estimated from the lyrics`. Not used for an instrumental, for a cover or a repaint (the source sets the length), when "thinking" / "enhance" is on (the language model chooses), nor when a duration is set by hand. `STUDIO_AUTO_DURATION=off` keeps the engine's 120 s.
- NVIDIA card of 4 to 8 GB (Turing or newer): the installers (`install.sh`, `install.bat`) now ask whether to use the normal mode or the stream mode, with what each costs, measured on an RTX 5060 8 GB. The choice is kept in `hardware_profile.env` (`HW_MODE_PREF`) together with the stream settings for such a card (`ACESTEP_STREAM_COMPUTE=bfloat16`, `ACESTEP_STREAM_RESIDENT=auto`, `ACESTEP_STREAM_RESERVE_GB=1.5`, `ACESTEP_LM_CUDA_GRAPH=1`), which the launchers pass to the engine unless the environment or `ACE-Step-1.5/.env` already sets them. No more `.env` editing. It can be changed without reinstalling: `./run.sh --mode normal|flux`, `run.bat --mode normal|flux`. Cards of 3 GB or less still go to the stream mode by themselves, cards above 8 GB stay in the normal mode. New files: `hardware-mode.sh`; `write-hardware-profile.py` gets `--can-choose`, `--get-mode`, `--set-mode`.
- LoRA catalog window: search box (name, genre, tags), model size buttons (All / XL / 2B, set by default on the size of the loaded model) and genre list, with a count of the entries shown. A LoRA whose size is not known is never hidden by the size filter.
- LoRA catalog: three XL LoRA by RyanOnTheInside (techno, alternative, lo-fi), pinned to a commit and a checksum, tested by the maintainer.
- The engine now restarts by itself after a lost CUDA context ("Sticky error", illegal memory access, device-side assert...). A generation that fails with such an error gets a clear message, the engine is stopped and restarted by the pipeline manager, and the queue waits for it (5 minutes at most) before it starts the next generation. A plain error such as "out of memory" restarts the engine only when it happens twice in a row. Server log: `[Pipeline] CUDA context lost: restarting the engine`, `[queue] the engine restarts after a CUDA error: the next generation waits for it`, `[queue] the engine is back`.

### Fixed
- Training tab: the "Configuration du modèle" panel is gone. It listed a hidden folder (`.cache`) as a checkpoint and the first model alphabetically (`acestep-v15-base`) as the config, and its "Initialiser le service" button reloaded the generation engine behind the Studio's back (with options such as quantization that break LoRA and the stream mode), while the LoRA training and the preprocessing use their own model, chosen in the "Entraîner le LoRA" tab. The two routes behind it (`/api/training/init-model`, `/api/training/checkpoints`) are removed with it.
- Linux: stopping the Studio with Ctrl+C no longer closes the whole browser. When the browser was not running yet, the page was opened by a process that stayed in the terminal's process group, so Ctrl+C closed Firefox with its other tabs; the browser is now started detached (its own session), and only the Studio stops.
- Create page: changing the model now also sets "Shift" (turbo: 3, base / SFT: 1), as it already did for Steps, Guidance and ADG; it stayed on 3 when switching to a base model. The user can still change it afterwards. On a turbo model the slider offers 1, 2 or 3 (the only values these models accept); on base / SFT it stays continuous from 1.0 to 5.0.
- Create page, advanced settings: the "Shift" slider was after the seed, far from Steps and Guidance; it is now right under them. Its help said "not effective for turbo" / "only affects the base model", which was wrong: the turbo models use it (3 with 8 steps, and they round any value to 1, 2 or 3), the base and SFT models use 1 with about 50 steps. Texts corrected in the six languages.
- Time signature: the song sheet showed "4" for one song and "4/4" for another (the engine answers both ways), and the "Time" menu of the Create page listed 2, 3, 4, 6. Both now show the full form (2/4, 3/4, 4/4, 6/8). Only the display changes: the engine still receives 2, 3, 4 or 6.
- LoRA panel after a change of tab: the Create page is rebuilt when you come back from Library, Training... and forgot that the LoRA was loaded (the engine still held it), so "Load" answered 422 "Adapter name already in use". The panel now reads the real state from the server when the page opens (loaded, path, scale, on/off), and takes "already in use" for "already loaded". The server also forgets the LoRA when the engine restarts.
- LoRA on an XL model in normal mode with a card of 8 GB or less: the engine moves the whole model to the card to load the adapter and ran out of memory ("CUDA out of memory" in `add_lora`, then an engine restart). The load is now refused before the engine is asked, with the way out (flux mode: `./run.sh --mode flux`), and an out-of-memory reply from the engine for any LoRA gets the same explanation.
- Start-up screen (`run.sh`, `run.bat`): a card of 4 to 8 GB that chose the stream mode was announced as a "small card"; it now says "stream mode chosen" and how to go back (`--mode normal`).
- Normal mode on an 8 GB card, lyric alignment (LRC) and lyric score: on a 3-minute track the card could run out of memory ("CUDA out of memory, tried to allocate 172 MiB" in `get_lyric_timestamp`; the synchronized lyrics were missing, the track itself was fine; one LRC out of six in a test log). The cross-attention of the alignment is now computed 4 heads at a time (`ACESTEP_ALIGN_HEAD_CHUNK`) and only the heads the alignment reads are kept, instead of the weights of all the heads of a layer at once, with several float32 copies while the softmax runs. Same values as before (new tests compare with the plain decoder). Stream mode is unchanged. The first version of this fix edited the model files of the repository, but the engine runs the copy of the model code that comes with the checkpoint (`models/modules/transformers_modules/<model>/`), so it had no effect (the same error came back in a test log); the attention function of that copy is now replaced at run time (`models/common/alignment_attention.py`).
- Stream mode, lyric alignment (LRC) and lyric score: on a PC with 32 GB of RAM the engine's memory grew by about 17 GB in 9 seconds during the LRC (0.5 GB per DiT block, measured on Windows) and the PC froze for several seconds. Each streamed block computed the cross-attention of all its heads on the card and sent them all to the processor, although only a few heads of a few blocks are read. The blocks now keep only those heads on the card side (`alignment_heads`, `StreamPool.select_alignment_heads`) and send nothing else, the self-attention weights included; the values are the same (new tests compare with the plain decoder). The LRC also gets faster (the transfer was about 4 s on a 4-minute track).
- LoRA recommended settings (panel and catalog): on a turbo model, "Guidance: 7" now reads "Guidance: 7 (ignored by turbo models)" (the engine forces the guidance of a turbo model to 1.0, so the author's figure only counts for a base or SFT model).
- Create page, advanced settings: the six CFG presets (Default, Clear vocals, Creative, Cover, Strict, ADG) are laid out in two rows of three, and the four menus of the sampling row (format, method, sampler, scheduler) have centred titles and values; the format menu reads "FLAC" / "MP3" (the long text stays in the tooltip) so that it fits like the others.
- Create page, advanced settings: the Guidance (CFG scheduling) block is now a collapsed panel like LoRA, placed right after Shift, and is hidden on turbo models where it has no effect; the "Audio format" menu sits on the same line as the three other sampling menus.
- Create page: the DCW quality correction block is now hidden on non-turbo models (it was greyed out and unusable there), and DCW is never sent enabled to a non-turbo model, even if an old saved setting had it on.
- Create page, advanced settings: removed the duplicates of the AUDIO block (read-only task type, repaint strength and the start/end fields of the region, which were even shown outside repaint mode); only the inpainting mode and the instruction remain. The four sampling menus now keep their selects on one line whatever the width of the panel, even when a title wraps.
- Repaint: the "Repaint mode" menu is gone from the advanced settings. The engine's three modes are only steps of the strength (0 = conservative, 1 = aggressive, in between = balanced), so the "Strength" slider of the AUDIO block now drives it alone; the help text under it states the direction clearly (0 % = stay close to the original, 100 % = regenerate freely).
- Create page, advanced settings: removed the last duplicate of the AUDIO block, the "Audio cover strength" number field of the Transform section (the "Audio cover strength" slider of the AUDIO block does the same).
- Audio block: three new modes, Lego (add a track), Extract (isolate a track) and Complete (add the missing tracks around one), for pure base models only (XL Base, Base). The track is chosen in the AUDIO block, which replaces the "Track name" and "Complete track classes" fields of the advanced settings. The server now builds the engine instruction from the chosen track (it used to send the generic text-to-music sentence, so the engine did not know which track to make), and refuses the request with a clear message when the model is a turbo/SFT one, when no source audio is loaded or when no track is chosen. The Create button is disabled with the same explanation.
- Flow-edit moved from the advanced settings (where it sat under DCW, and was offered even for plain text-to-music) into the AUDIO block, in Cover mode only once a source audio is loaded: the engine needs that source audio. It is never sent enabled outside Cover mode.
- Lego and Complete: option "Also make a mix with the original" (on by default, level of the new track 80 % by default). The engine only returns the new track; the server now also builds a mix with the source audio (ffmpeg, no clipping) and saves both songs, "(stem)" and "(mix)". For Lego the mix is only made when the region covers the whole audio. Warnings in the AUDIO block when the Lego region is shorter than 3 s (the engine's minimum) and when Style is empty; the server now falls back on the requested track name (e.g. "guitar") instead of "pop music" as caption.
- Server terminal: the `[Generate]` line now also shows the key, the guidance, the shift, the ADG and the seed that is really sent to the engine (`key=G major, guidance=7, shift=1, adg=on, seed=2900000000`, or `seed=random`), to compare a good generation with a bad one and to check that a fixed seed reaches the engine.
- Region fields (Repaint / Lego): the arrows of the start and end fields no longer climb past the end of the audio; typed or stepped values are kept between 0 and the length of the loaded audio (and the end never goes before the start).
- Server terminal: the `[Generate]` line shows the region of a Lego / Repaint (`region=0-end`), and a `[Mix] no mix made: ...` line says why no mix was built (option off, region that does not cover the whole source, ...).
- Mix with the original (Lego / Complete): the option and its level were dropped on the way to the server (App.tsx rebuilt the request without them), so no mix was ever made; they are now forwarded.
- Guidance: Lego, Extract and Complete on a base model start at 5 instead of 7 (measured on an XL Base: 5 gives the fewest artefacts, below 4.5 the track loses the thread). It works in both orders, mode first then model or model first then mode (changing the model used to put 7 back); a value changed by hand is never overwritten, and leaving the per-track modes puts 7 back only if 5 is still the value the Studio had set.
- New "Studio" tab (menu, `/studio`): the audio editor shown inside the app, with a search bar over your songs (title, style, tags). A click on a song puts it on a new track of the editor, so several songs can be stacked and mixed. The editor got a small entry point for it (`RequestAddTrackFile`: the file goes on the first empty track, or on a new one). First step towards adding generated instruments to a song from this tab.
- Studio tab fixes: typing in the search bar no longer blanks the screen (a song whose tags are a plain text crashed the filter); the green mark next to a song follows the editor (it goes away when the track is deleted); a selector chooses "All my songs", "My Workspace" or a named workspace; a new track in the editor takes the first free "Channel N" name instead of repeating one after a track was deleted.
- Studio tab, "Add an instrument": under the song list, pick a song that is in the editor, an instrument (keyboards, percussion, brass, guitar, bass, strings, synth…), a style, a Base model and the guidance (5 by default), then "Generate and add as a track". It runs Lego over the whole song with the settings measured best (50 steps, shift 1, ADG, FLAC, no mix, key / tempo / length taken from the song) and the new track alone comes back as a new track of the editor; the song list is refreshed too. Needs a Base or XL Base model.
- Studio tab, "Add an instrument" fixes: the Base model is now loaded before the generation (the engine used to keep the model that was active, a Turbo one, which clamped the steps to 8 and the guidance to 1 whatever the panel said); a "part of the song" range (from / to in seconds, or the "Selection" button that takes the range selected in the editor) generates only that part, and the new track is cut to it and placed at its start in the editor.
- Studio tab: the song list was cut at the 100 newest songs, so the older ones (made with earlier models) could only be reached by searching. It now shows how many songs match, a "Show more" button adds 100 at a time, and each row names the model the song was made with.
- Studio tab: a "Select" button over the song list lets you tick several songs (or "Select all shown") and delete them at once, with the usual confirmation.
- Removed from the advanced settings: the "Instruction" field (the server already picks the right instruction for each task, and a text left over from another mode could silently spoil a generation) and the "Convert to Codes" / "Transcribe" buttons (they only wrote to the browser console).
- Studio tab, "Add an instrument": the "Selection" button takes the selected range, or, when there is none, the span of the selected clip. Also puts back the editor's own `GetRegion` (a previous change had replaced it by a copy without the loop flag); the Studio uses a separate `GetStudioRange`.
- Studio tab, "Add an instrument": BPM, key and seed fields. The tempo and key of the chosen song fill them and can be corrected (a wrong tempo or key stored with the song, e.g. 50 bpm for a track that is really around 85, made Lego produce noise); empty = left to the engine. A typed seed makes a run repeatable; empty = random.
- Studio tab, "Add an instrument": any clip on the editor timeline can now be the source, not only the songs picked from the list: a file loaded with File > Load from computer, a stem, a mix. The clip is sent to the server as it plays (trimmed included) and used as the Lego source; its tempo and key are left empty to fill in.
- Studio tab, "Add an instrument": the source follows the clip selected in the editor (the one with the yellow border) instead of staying on the last clip added, which made a generation start from the wrong stem; long clip names are shortened from the front in the menu, so stems of the same song (...-drums, ...-other) can be told apart.
- Studio tab, "Add an instrument": sends the same vocal language and time signature as the Create tab (its saved settings, 4 by default) instead of leaving the engine defaults (en / N/A), so a Studio run matches a Create run on the same song.
- Cleanup: removed the empty `package-lock.json` at the repository root (no `package.json` there, it was added by mistake) and added it to `.gitignore`.
- Models: added **XL Base BF16** (`acestep-v15-xl-base-bf16`, 4B, about 10 GB, from `marcorez8/acestep-v15-xl-base-bf16`) to the model menu with download on demand; it is a pure base model, so Lego, Extract and Complete accept it, and it fits an 8 GB card.
- Create tab: the "Mix with the original" option of Lego and Complete is now off by default (the stem alone is returned; mixing is still one click away, and the Studio tab mixes on separate tracks).
- Models: added **XL Base** (`acestep-v15-xl-base`, 4B, about 18.8 GB, from `ACE-Step/acestep-v15-xl-base`) to the model menu with download on demand (it needs 12 GB of VRAM, so it sits behind the "more VRAM" link on smaller cards).
- Studio tab: the editor (AudioMass) can be shown in French. A new file, `app/server/audio-editor/i18n-fr.js`, replaces its English texts on screen (menus, toolbar, tracks, effect windows, messages, welcome window) from a dictionary of about 560 entries, so AudioMass's own files stay untouched and updating the program stays simple. It follows the application language (and switches without reloading the editor); a text that is not in the dictionary stays in English; clip names and what you type are never translated.
- Editor: the Frequency Analyser, Spectrum Analyser and Multitrack Mixer windows (and the About / offline pages) showed the whole application inside the small window, because the editor is served under `/editor/` and these windows were opened from the site root; they now open from `/editor/`. The three windows are also translated.
- "Edit the audio" (song menu, song page, side panel) and "Open all in the editor" (stems window) now open the Studio tab, the integrated editor, and put the audio on its timeline (one track per stem, named after the song), instead of opening a separate AudioMass page.
- Fixed a test that checked the editor window paths in one exact form: it now accepts the folder of the current page as well as `/editor/`.
- Studio / editor: a track added from the stems window ("Open all in the editor") or generated with "Add an instrument" now gets a channel named after it ("Drums", "Bass"... instead of "Channel 3"); a second one with the same name becomes "Drums 2". Songs and loaded files keep the editor's own "Channel N".
- Studio: new "Export the mix to the library" block under the song list. It mixes the editor timeline as it sounds (volumes, pans, mutes, solos), or only the selected range, and saves it as a new song of the library (WAV, tagged `studio`, `mix`; title optional, dated by default). The editor's own File > Export only downloads a file to the browser.
- Studio: new "Projects" block. The editor session (tracks, clips, volumes, pans, fades, markers, tempo) is saved on the server for the signed-in user (`app/server/data/studio-projects/`, not versioned) and can be reopened, replaced or deleted from the Studio tab, instead of the editor's own "save session" that only downloads a file. New route `/api/studio-projects`. Also: two files added to the editor in quick succession no longer land on the same empty channel (the second renamed the first).
- Studio: the three blocks under the song list (Projects, Export, Instrument) are now tabs, folded by default, so the song list keeps the room (it was squeezed to one or two rows). A click opens a block, a second click folds it; each block stays alive while folded (typed text, running generation), the tab shows the open project and a dot while a job runs, and the open tab is remembered.
- README: the multitrack editor screenshot now shows the Studio tab (song list, projects / export / instrument tabs), and its caption says so.
- Studio: the first song put in an empty editor gives its tempo and time signature to the editor's beat grid (the BEAT / TEMPS button, 120 BPM and 4/4 until then); the next songs do not change it, and the grid is not switched on. A signature the grid does not have (2/4) or a missing tempo leaves that setting as it was.
- Studio / editor mixer: the Master strip stays pinned at the right edge of the mixer window when there are more channels than the window shows (it was pushed out of view); the channels scroll underneath it.
- Studio / editor mixer: the strips narrow (92 px down to 76 px) so that all the channels and the master fit in the window, e.g. 6 channels + master; beyond that the row scrolls sideways (the mouse wheel too) with the master pinned at the right edge.
- Studio: the editor no longer loses its work when another page of the application is shown (the Studio is kept alive behind it, and stops its sound), and closing or reloading the browser tab while the timeline holds work that was not saved as a project now asks for a confirmation.
- Studio: automatic backup of the editor. About every 30 seconds, once a change has stopped (not in the middle of a drag), the session is stored as the user's backup (`app/server/data/studio-projects/<user>/draft.amss`, one per user, overwritten each time, not listed with the projects); the projects block shows the time of the last one. After a crash, or if the page was closed, the Studio offers to restore it (or discard it) when the editor is empty. Saving or opening a project, or emptying the timeline on purpose, drops the backup. New routes `GET/PUT/DELETE /api/studio-projects/draft` and `GET /api/studio-projects/draft/file`. The "unsaved work" check also notices a clip that got new audio (an effect, a cut).
- Studio, "Export the mix to the library": a Format selector (FLAC by default, MP3 or WAV; the choice is remembered). The editor still mixes to a WAV, and the server converts it with ffmpeg before storing the song (FLAC level 8, MP3 variable bit rate about 245 kbit/s), so a long mix no longer fills the library with huge WAV files. The upload limit of song audio goes from 50 to 200 MB (a stereo WAV is about 10 MB per minute). A conversion that fails answers 422 with ffmpeg's last lines. New service `services/audio-transcode.ts`.
- Studio, tempo match: a song added to a project that already holds something is brought to the project's tempo when its own tempo is known and differs by more than 2 %. The server stretches the audio with ffmpeg (`atempo`, same pitch, new route `POST /api/songs/stretch-audio`, ratio between 0.25 and 4) and the editor receives the stretched WAV, named `Title (100 BPM)`; a note under the song list says what was done. Stays between half and double speed (beyond that the stretch sounds bad and usually means a half-time reading of the tempo), and the song is added as it is if the stretch fails. A box "Match the tempo of the project" (on by default, remembered) turns it off. The first song still sets the tempo of the project. The editor gets `GetBeat()`.
- Automatic check on GitHub (`.github/workflows/ci.yml`, on every push to master and every pull request): type check and the unit tests of the app and the server, then an end-to-end test of the Studio's editor in Chromium (`app/e2e/studio_editor_e2e.py`: two files on two tracks, tempo, mixdown, save the session and reopen it). The end-to-end test also runs by hand with `pip install playwright && playwright install chromium && python3 app/e2e/studio_editor_e2e.py`; it needs no server and no GPU.
- Studio editor in French on a French browser: the editor (AudioMass) took the language of the application only from the saved choice (`language` in the browser storage), but the application follows the browser's language until a language is picked by hand and then saves nothing, so a French browser got a French application next to an English editor. The editor now falls back on the browser's language too (a language picked by hand still wins).
- Studio export to the library when ffmpeg cannot run (Windows Smart App Control refusing `avcodec-62.dll`): the FLAC or MP3 is now written by the engine's Python (soundfile / libsndfile) instead of failing with "The mix could not be exported"; the terminal says `[audio] ffmpeg could not convert (...)`. The tempo match still needs ffmpeg (the song is then added as it is, with a message). TROUBLESHOOTING section 46 and the Windows checklist say so.
- Without ffmpeg (Windows Smart App Control refusing its DLLs): the track mix with the original, the tempo match of the Studio, the loudness normalisation and the mastering now fall back on `app/server/audio-tools/audio_fallback.py`, run with the engine's Python (numpy, scipy, soundfile), when ffmpeg fails. Measured against ffmpeg on a test piece: integrated loudness within 0.03 LU, true peak within 0.01 dB, stretched length and pitch right. Differences: a phase-vocoder stretch, mastering filters that follow the same settings but not the same filters (the harmonics exciter is an approximation). The video render still needs ffmpeg. CI installs numpy, scipy and soundfile so these tests run on GitHub.
- Stream mode (small cards): the VAE encoder, which turns audio into latents for a cover, a repaint or a reference audio, now runs on the card, in float32, like the decoder already did. It ran on the processor, where the cover of a 246 s song spent 4 min 12 s in "Encoding audio chunks" (22 chunks at 11.5 s) against 8 s for decoding 300 s on the card. It tries 15 s chunks, then 10 s on a lack of memory, then gives the work back to the processor; the VAE goes back to the processor afterwards. The terminal logs `[small_gpu_stream] VAE encode on ...` and `audio encoding steps: ...`. `ACESTEP_STREAM_VAE_ENCODE=0` turns it off. Not measured on a card yet: the gain is to be read in the next cover's log.
- Create tab, Audio section: an imported audio now shows up at once in the workspace list (and the library); before, the list only refreshed after leaving the Create tab and coming back. The same goes for deleting an uploaded audio and for its length being filled in.
- Create tab, Audio section: when an audio is picked (library, upload, link or drop) a window opens and analyzes it by itself. The engine converts the audio to codes and its language model reads them: style description, lyrics, BPM, key, time signature, length and language. Each field has a checkbox (fields that already hold something start unchecked) and "Apply" writes the checked ones into the form. A new "Analyze this audio" button on the loaded audio reopens it, and a checkbox in the window turns the automatic opening off. Needs the engine's language model (not started with `--no-lm`); refused while a generation runs. The engine's analyze event is now reachable by name (`analyze_src_audio`); new route `POST /api/audio-analysis`.
- Audio analysis window: it is now drawn on the page itself (the search bar of the workspace no longer hides its top when the window is not full screen). The language model's lyrics and language are an estimate, often wrong (invented English lyrics for a song in French): they are marked as such and not checked by default.
- Audio analysis: the result is kept with the imported audio (new `analysis` column on `reference_tracks`, filled when the audio comes from the workspace or the library) and shown in the song details panel: style, lyrics, BPM, key, time signature and length.
- Audio analysis: when Whisper is installed, its transcription replaces the language model's lyrics (which were invented, often in English) and its recognised language replaces the model's. The lyrics and the language are then checked by default and marked "Whisper transcription"; without Whisper they stay an unchecked estimate. An empty transcription (instrumental) gives no lyrics. Whisper code moved to `services/whisper.ts` (same behaviour for the upload route); the lyrics now keep one line per sung phrase.
- Audio analysis: the window now opens by itself only for an imported file or a recording, no longer when an audio is picked from the library or a link (the "Analyze this audio" button still opens it on demand).
- Whisper is now also looked for in the Studio's own Python environment (`.venv`, `venv`, `env`, `Scripts` on Windows), where `pip install openai-whisper` puts it, as well as in `WHISPER_PATH` and on the PATH (`whisper.exe` on Windows). When it is missing the server says so once in its terminal, and the analysis window warns that the lyrics are the model's invention and how to get a real transcription.
- Whisper lyrics: the sections [Verse] / [Chorus] / [Bridge] / [Outro] are rebuilt without touching a word (`services/lyrics-structure.ts`): a pause of 2 s or more between two phrases starts a new stanza, stanzas that come back (even sung a little differently) are the chorus, a silence of 10 s or more is an [Instrumental] (an [Intro] at the start). The labels are a guess from the pauses and repetitions. The "..." / ♪ lines Whisper writes for music are dropped.
- When Whisper fails, the server terminal now shows the end of its error message (`Whisper exited with code 1: …`).
- Whisper lyrics: the model is now `small` by default (`base` mishears sung words: "l'agneau" came out as "l'anio"); `WHISPER_MODEL=medium` (or tiny / base / large) picks another one. `--condition_on_previous_text False` avoids the repeated-phrase loops. A run of more than 6 phrases with no pause of 2 s is now cut at its longest pause (at least 0.5 s), so that a song sung with short pauses still gets its sections. `WHISPER_DEBUG=1` prints Whisper's phrases with their times in the server terminal, to tune the section detection.
- Whisper lyrics: the sections are now found from the times of the WORDS (`--word_timestamps`). Whisper's own segments follow each other without a gap (0-19 s, 19-29 s...), which hid every pause of the song; the phrases are rebuilt from the words, cut at a pause of 0.6 s or at a comma / full stop, and the stanzas follow the pauses between phrases. `WHISPER_DEBUG=1` prints these phrases with their times.
- Whisper runs one transcription at a time (a queue), and the upload no longer starts its own transcription when the analysis window will do it: two Whisper processes at once fought over the card and over the first download of the model, which made the first run fail.
- Whisper lyrics: the guessed [Verse] / [Chorus] tags are no longer written (they were often wrong on real songs, and a wrong tag is worse than none). The lyrics come as phrases, one per line, with a blank line between stanzas (a pause of 2 s or more), to ease the manual tagging. `WHISPER_SECTIONS=1` brings the guessed tags back.
- Installers: `install.sh` and `install.bat` now install Whisper (`openai-whisper`) at the end of the Python dependencies, so the real lyrics of imported audio work right after a fresh install. Non-blocking: if it fails, the app still runs.
- Create panel: Simple / Custom switch is back, as a VIEW only. Both views share the same fields and the same payload (the old modes built diverging payloads, see TROUBLESHOOTING 12 and 24). Simple shows the song description, language/voice, title, quick settings and the LoRA panel, and hides audio, lyrics, style, LRC and advanced settings; hidden fields that are filled are still sent and a warning says so. The choice is remembered; Custom stays the default.
- Create panel: the "Describe your song" box is always shown in the Simple view; in the Custom view it only shows when OpenRouter is on (it is what expands it) or when it already holds text.
- Create panel: the Create button is greyed, with a short hint, when there is nothing to send, instead of starting a generation that fails with a 400 ("Generation failed. Please retry."). Custom view: no description, style, lyrics or audio. Simple view: an empty description is enough to block, even if hidden fields are filled, so nothing starts from fields the user cannot see.
- Create panel: without OpenRouter, the song description is now expanded into style and lyrics by the engine's local LM (create_sample, the same as the Gradio Simple mode), as long as an LM is loaded. Same rules as the OpenRouter pre-flight: only when the lyrics are empty, what you typed (style, BPM, key...) always wins, one draft at a time after the running jobs. If the LM fails, the song is generated without the draft when something else can carry it, otherwise nothing starts and a message says why. Without OpenRouter and without a loaded LM, a description alone still blocks Create.
- Local LM draft: a tempo written in the song description ("90-95 BPM", "120bpm", "BPM: 100"; a range gives its middle) is used instead of the LM's guess, which a small LM (0.6B) often gets wrong. A BPM set by hand in the quick settings still wins over both.
- Local LM draft: when the language is on Auto, the language the LM wrote the lyrics in (e.g. French) is now sent to the engine; it used to receive "unknown" for lyrics already written in French. A language chosen by hand always wins. `/api/generate/create-sample` no longer answers a made-up "en" when the LM gave no language.
- Song list: "Cancel all (n)" now counts the generations still waiting for their turn (clicks whose style/lyrics draft is not written yet), like the Create button's n/10 does. After 9 clicks it said 2 (the jobs the server knew) while 9 cards were waiting; it also now shows up while only drafts are waiting.
- Cancel all: "Cancel all" now also interrupts the generation running on the GPU (it used to only mark it cancelled: the engine finished it, about 30 s of GPU for nothing). The two-step cancel/reset button could never reach its second step, since the button hid itself as soon as the counter fell to 0.
- Local LM draft: a click still waiting in the queue can now be cancelled (card or Cancel all): its abort was only registered once it reached its turn, so a waiting click still started its draft and its song after the cancel. A cancelled click never generates, even when a style or lyrics were typed.
- Create queue: the local-LM draft of a click now waits until the previous click has handed its generation to the server. Before, the next draft started in the gap before the job was registered, so two drafts ran back to back and the first generation sat behind the second one in the engine (the LM blocks it), out of reach of a cancel.
- Reset / Cancel all: the engine's cancel flag is only armed when a generation is queued or running. Armed with none (a cancel during an LM draft), it stayed set and stopped the next generation at its first step.
- Startup LM: the launcher now also reads `ACESTEP_LM_MODEL_PATH` (the variable `ACE-Step-1.5/.env.example` documents) to choose the language model the engine starts with; only `LM_MODEL` was read, so a `.env` written as documented always started the 0.6B. `LM_MODEL` still wins when both are set.
- Status panel: the LM name shown (and stored with the songs) was a hard-coded 0.6B until a model switch, since the engine's /health never reports its LM. It now starts from the LM the launcher started the engine with (`LM_MODEL` / `ACESTEP_LM_MODEL_PATH`), so a 1.7B start no longer shows "LM 0.6B".
- Song details: with a random seed the real seed used by the engine (one per batch item) is now stored with each song, so the "Seed" row shows the actual number instead of -1 and it can be reused.
- LoRA export: the trainer reuses one `final` folder, so an export used to carry the weights of the previous run of the other type (a LoKr inside a "LoRA" folder, and the engine prefers `lokr_weights.safetensors`, so the wrong adapter loaded). Only the files of the trained adapter type are copied now (type from the training record, else the newest weights file).
- Cancel: a cancel that arrives while the audio is being decoded (nothing checks the flag there, so the song finishes) no longer stays armed in the engine and stops the next generation at its first step; the flag is cleared when `generate_music` ends. The server also logs what a reset did (`[Reset] ...`).
- Cancel: the engine now stops the diffusion at the next step whatever the model's code does. Community checkpoints such as `acestep-v15-xl-turbo-bf16` ship their own modeling code, which never reads the cancel flag, so a cancel in the middle of the diffusion was ignored and the song was finished anyway; a guard on the decoder now does the check.
- Cancel: the engine logs a user cancel as one info line instead of an `ERROR` with a full traceback.
- Cancel: the Studio's terminal prints `Generation cancelled by the user` for a cancelled generation instead of `Generation failed: … Error: Generation cancelled`.

## 2026-10-21

### Documentation
- `TROUBLESHOOTING.md` section 61: small card with little RAM (freeze, "Sticky error", cover unload delay, Windows page file on a fast disk, Re-Size BAR).

### Fixed
- Windows/small cards: a music generation could start while the AI cover of the previous song was still being made. Both use the card, the engine ran out of memory ("CUDA error: out of memory", then "Sticky error": every later generation failed until restart). The queue now waits for the cover in progress (5 minutes at most) before it starts the next generation. The cover itself already waited for the music jobs.

### Added
- Covers: `ACESTEP_COVER_IDLE_S` (seconds, at least 5; in `ACE-Step-1.5/.env`) sets how long the AI cover worker stays loaded after the last cover. It keeps about 9 GB of RAM while loaded, so a PC short of RAM can free it sooner (the next cover reloads it in a few seconds). Default unchanged: 180 s.

### Fixed
- Alignment of the lyrics (LRC) and lyric score: the decoder returned the cross-attention of all 32 layers x 32 heads, and several copies of it were made, which filled about 31 GB of RAM on a track (the PC froze on Windows). It now returns only the layers and heads of the alignment configuration, joined in the configuration's order, and stops after the last layer needed. The scorer reads the same values (new tests compare with the full attention).
- Stream mode: after the synchronised lyrics (LRC) or the score, the engine kept about 6 GB of DiT blocks on the card, so the AI cover worker (SDXL Turbo) ran out of memory and crashed. The card is now given back once the lyric alignment and the score are done (`give_card_back_if_active`); the regular card mode is not affected.

### Changed
- Windows: the Desktop and Start menu shortcut now starts `run.bat --quit-on-close`, like the Linux launcher: closing the last browser page stops the server and the engine, and the console window closes with them (it stays open only after an error). Running `run.bat` by hand keeps the old behaviour (the Studio runs until the window is closed). Re-run `create-shortcut.bat` to update an existing shortcut.

## 2026-10-20

### Added
- Windows: `create-shortcut.bat` creates the "ACE-Step Studio" shortcut on the Desktop and in the Start menu, with the icon from `app/docs/Ace-Step UI.ico` (`--no-desktop`, `--no-menu`, `--remove`). `install.bat` runs it at the end.

### Fixed
- Windows: the "Delai de generation" line printed by `run.bat` at start-up was empty in small-card stream mode when no delay was configured; it now shows the engine's default (600 s), like `run.sh`.
- LoRA panel: the hint under the trigger word no longer says the style applies only with it. A LoRA acts on every generation whatever the prompt (the word is the author's recommendation to bring the style out more).
- Windows: the "already running" check of `run.bat` sat inside the argument loop, so it never ran when `run.bat` was started without arguments (a second launch started a second server). It now runs once the arguments are read, and asks PowerShell (.NET) for the listening TCP ports instead of reading `netstat`.
- LoRA panel, fresh install: after installing a LoRA from the catalog, "Load" sent the default path `./lora_output/final`, which does not exist yet (error 422 "LoRA path not found"), while the drop-down already showed the new LoRA. The panel now picks the first LoRA of the list whenever the chosen path is not in it, including when the list is refreshed after an install.
- Windows: the length of a song could not be read when Smart App Control had not yet accepted `ffprobe.exe` ("Failed to get audio duration"), although `ffmpeg.exe` already ran. The server now falls back to the engine's Python (soundfile) when ffprobe cannot be run, and `install.bat` / `run.bat` wait for `ffprobe.exe` (and `ffmpeg.exe`) like they wait for the other native files.

## 2026-10-19

### Version 2.0.0
- The project moves from 1.0.0 to 2.0.0: the way the app is used on a mid-range card has changed radically. An 8 GB card (RTX 5060 tested) now runs the XL model in stream mode with LoRA adapters and AI covers (SDXL Turbo), and the 5Hz LM runs on CUDA graphs without growing the card's memory. Measured on that card, an XL LoRA costs about 0.6 s on a 9.3 s DiT pass (under 1% of a 179 s generation); on Turbo it costs nothing (24 of 24 blocks stay on the card). `app/package.json` and `app/server/package.json` carry the new number.

### Added
- `create-shortcut.sh` (Linux): creates the "ACE-Step Studio" launcher in the applications menu and on the desktop, with the icon from `app/docs/Ace-Step UI.ico` (converted to PNG, which desktops read better). `install.sh` runs it at the end; it can be run again at any time (`--no-desktop`, `--no-menu`, `--remove`). The launcher starts `launch-ace-step.sh`, so closing the page stops the Studio.
- `run.sh` / `run.bat`: a second launch while a session is running is now refused before it touches anything. It checks the web port (3001 by default) and the engine port (8001); if one answers, it prints a message (with the address to open) and exits, instead of emptying the running session's Gradio cache and fighting it for the card and the ports. `--gradio-only` only checks 8001. The Windows check asks PowerShell for the listening TCP ports (IPv4 and IPv6), so it does not depend on the language of Windows.
- Small-card stream mode: LoRA adapters now work (on any card in this mode, the 2 GB one included). PEFT cannot wrap blocks that pass through two card slots, so the adapter is added where the weights arrive: right after a block is copied to the card, `weight += strength * alpha / r * (B @ A)` is worked out on the card in float32 and rounded once into the weight. The RAM copies are never touched, so switching the adapter off, changing its strength or removing it only rebuilds the card copies (no copy of the base weights is kept). PEFT LoRA adapters on the linear layers of the DiT blocks are supported (`r`, `lora_alpha`, `use_rslora`, `rank_pattern`, `alpha_pattern`); DoRA, transposed weights and LoKr are refused with a reason; weights outside the blocks are ignored and counted in the message. The factors travel over the bus with each block (a few percent more). The panel's "Load" is no longer greyed out in this mode and `POST /api/lora/load` no longer answers 409
- 5Hz LM (PyTorch backend, NVIDIA cards): the one-token decoding steps now run through CUDA graphs. A step was limited by Python launching hundreds of small kernels (about 28 ms per token, the same for the 0.6B and the 1.7B model); a graph replays them with one call. The key/value pairs of the prompt are copied into a fixed buffer, one graph is captured per window of 256+ positions as the generation grows, and the second step is run both ways and compared before the graph is trusted. If anything differs or fails, the usual decoding goes on. Measured on an RTX 5060 8 GB, 895 audio codes: 0.6B 25.8 s to 14.5 s, 1.7B 28.1 s to about 20.5 s. On by default with CUDA; `ACESTEP_LM_CUDA_GRAPH=0` turns it off, `=1` forces it elsewhere (ROCm). The sampled tokens may differ from the usual loop's on a close call (the rounding changes); the result is as valid, not identical
- 5Hz LM: it is warmed up with a few made-up passes when it is loaded, so the first generation after the start (phase 1 went from 10.7 s to 2.4 s with the 0.6B) is no longer slower than the next ones. `ACESTEP_LM_WARMUP=0` turns it off
- `ACESTEP_LM_PROFILE=1`: one line of time per token and per part of the step in the 5Hz LM loops (measurement only, leave it off otherwise)
- `ACESTEP_MEM_DEBUG=1`: after each garbage collection on a card, `[mem]` lines say how much memory the card holds, how much of it Python can see (weights or other tensors), and what holds the largest tensors. About a second per line: for measurements only
- `[lm_graph]` and `[gc]` log lines: what the graphs cost to capture, what the card held before, at the end and after each generation, and what a garbage collection freed

### Fixed
- AI cover: the cover appeared in the song list once made, but the detail panel (and the player) kept the song with the default gradient until the song was clicked again. When the list is reloaded after the cover is saved, the selected song and the playing song now take its cover
- 5Hz LM graphs: the card kept 130 to 190 MB more after every generation (257 MB after the first, 1089 MB after the sixth, up to about 1 GB). Python could not see it: cuBLAS keeps a 32 MB workspace for every CUDA stream it runs on and never gives it back, and each graph capture created a new stream for its warm-up steps. The captures now share one stream per card. The card's memory stays flat from one generation to the next (3730 MB with the 1.7B model, 1394 MB with the 0.6B, over three long generations), and "Offloaded LLM to CPU" takes 0.01 s instead of 0.36 s

### Changed
- End of a generation: `gc.collect()` (0.35 s each, four times per generation, and it freed 0 MB every time in the measurements) now only runs when the card still holds more than 256 MB. Measured on short and long tracks: post-processing 2.3 s to 0.9 s
- 5Hz LM: the graphs, their buffers and the static cache are released explicitly at the end of each generation
- AI covers (SDXL Turbo) in stream mode: they were refused whenever `HW_MODE=stream`, even on a 6 to 8 GB card (stream mode is also used there when the XL model does not fit), where the card has the room. They are now refused only under 6 GiB of card memory (the size PyTorch sees, from `hardware_profile.env`); an unknown size still counts as too small. `STUDIO_COVERS_ON_STREAM=on` or `off` forces the answer. If the card turns out too full when a cover is made, the song keeps its default gradient, as before

## 2026-10-18

### Added
- Small graphics cards (3 GB or less, e.g. a GTX 1050 with 2 GB) now speed up generation instead of sitting unused: new hardware mode `stream`. The engine stays on the processor; the card runs the DiT one block at a time (the weights stay in RAM in bfloat16, two float32 slots on the card, the next block is copied while the current one is computed) and decodes the audio in small float32 tiles. Measured on a GTX 1050 (2 GB): a DiT step 12.7 s -> 1.26 s, audio decoding 170 s -> about 10 s, output equal to the processor's (relative difference 2e-6), 0.8 GB of VRAM for 30 s of audio. The engine part is `acestep/core/generation/handler/small_gpu_stream.py`, switched on by `ACESTEP_SMALL_GPU_STREAM=1`, which the Studio sets when `HW_MODE=stream`
- `install.sh` and `write-hardware-profile.py` (Windows) choose `stream` when PyTorch sees 3 GB or less on an NVIDIA card (a CUDA PyTorch must be installed: pick the GPU option, not "CPU only"); `STUDIO_SMALL_GPU=off` keeps the old mode. The mode appears on the start-up screen; the generation time limit is 1800 s
- In this mode the int8 quantization is off and LoRA adapters are refused with a clear message; AI covers stay unavailable (the card is kept for the music model), with their own explanation
- Small-card mode, condition encoder: the 12 text/lyrics/timbre layers (and the 4 layers of the audio tokenizer/detokenizer) now also pass through the card one block at a time (a second, smaller pool; its slots are given back before the DiT and the audio decoding). When the song is not a cover, the engine's audio tokenize/detokenize step is skipped: its result was thrown away in that case (`torch.where(is_covers > 0, hints, src_latents)`), so the output is identical. Covers, precomputed hints and audio codes keep the full path. On the GTX 1050 the condition encoder took 17.8 s of the 73.6 s for 30 s of music
- Closing the Studio page now stops the Studio when it was started with `--quit-on-close` (which `launch-ace-step.sh` does, so the desktop shortcut without a terminal window can finally be stopped): every open page keeps one `GET /api/presence` stream; when the last is gone for 20 s the server and the engine shut down, but never while a generation, a training run, a model download or a LoRA install is running. Nothing changes for a normal start from a terminal.
- Small-card stream mode, option for cards of 6 to 8 GB whose DiT does not fit (e.g. an XL model on 8 GB): `ACESTEP_STREAM_COMPUTE=bfloat16` makes the card compute in bfloat16 instead of float32, and `ACESTEP_STREAM_RESIDENT=auto` (or a number of blocks) keeps the first blocks on the card so only the others cross the bus at each step (`ACESTEP_STREAM_RESERVE_GB`, default 2.5, is left for the activations). If the card still runs out of memory the resident blocks are halved and the block retried. Both are off by default: the 2 GB behaviour is unchanged. Still no LoRA in this mode. Checked on the processor only; to be measured on a real card.
- Small-card stream mode: one line of figures is logged after each generation (`[small_gpu_stream] DiT … block runs in … s | weights: … GB streamed … GB/s, pinned RAM: … | computing … waiting for weights … | activations … | resident blocks …`), and the startup line says whether the RAM copies are pinned; a warning is logged when pinning failed. It tells whether the time goes to the bus, to the computation or to the activation transfers. `ACESTEP_STREAM_STATS=0` turns it off.
- Small-card stream mode, diagnostic `ACESTEP_STREAM_CHECK=1`: during the first generation each block computed on the card is compared with the same block computed on the processor in float32, and the log says whether the streaming changes the numbers (`[small_gpu_stream] self-check DiT: … worst relative difference … -> OK` or `SUSPECT`, the same for the condition encoder, then the figures block by block). Use a short track: the processor is slow.
- Small-card stream mode, diagnostic `ACESTEP_STREAM_MEMORY=1`: one line on the card's memory at the main points of a generation (start, after the condition encoder, before and after the DiT blocks are placed, after the card is given back, after the audio decoding): free memory, what torch holds (in use / idle cache) and, through `nvidia-smi`, what this program holds against what other programs on the card hold. It is meant to find where the card's memory goes between the first generations (the number of resident blocks went 21 -> 20 -> 18 on an RTX 5060). Off by default; nothing changes without the variable.

### Fixed
- Video Studio: the warning "the background video could not be loaded — an image is used instead" appeared although the video was loaded and played fine in the preview. Releasing the previous background video (when it is replaced or the style changes) makes the browser fire an "empty source" error on that old element, which was taken for a failure of the new one. The old element is now silenced before it is released (`services/backgroundVideo.ts`); a video the browser really cannot read is still reported
- Small-card stream mode: the same seed gave another track than the regular card mode. The engine runs on the processor there, and the starting noise was drawn by the processor's generator (float32) instead of the card's (bfloat16). The noise is now drawn on the card in the regular mode's format, so a seed gives the same starting point in both modes and the two can be compared fairly (`ACESTEP_STREAM_NOISE=cpu` brings the old draw back). A track made in this mode before this change will not come out again from the same seed.
- Bulk generation ("10 jobs"): the songs came out in a different order from their numbers (for example (1), (2), (10), (9), (3), (4)). The ten requests were sent to the server all at once, so they overtook each other (the browser's limit of parallel connections, parallel requests on the server) and the engine received them in a varying order. They are now sent one after the other, each waiting only for the server to accept it (not for the end of the generation), so the engine receives (1), (2), (3)… in order. The bulk counter is reset when the batch starts instead of when it ends, so a second click during the sending does not repeat the batch.
- Small-card stream mode: after each audio decoding the VAE left about 0.3 GB of weights on the card for as long as the Studio ran. The decoder's convolutions use the (deprecated, hook based) `weight_norm`, which keeps the weight it computes for each forward as an ordinary attribute; `Module.to("cpu")` moves parameters and buffers but not those attributes. The memory log (`ACESTEP_STREAM_MEMORY=1`) showed it: `torch in use` went from 0.03 to 0.35 GB after the first decoding and stayed there, which cost two resident DiT blocks (20 -> 18 on an RTX 5060, about 0.4 s more of weight copying on a 30 s track). The leftovers are now moved back to the processor right after the decoding (the next forward recomputes them), so the card keeps its room. To be confirmed on the real card with the memory log: `torch in use` about 0.03 GB after the audio decoding and 20 resident blocks on every generation.

### Changed
- Waiting window at start-up: opening the Studio while the engine is still loading its models (an ordinary start, a minute or two on a small card) now shows the "Starting the engine" window, with the pulsing bar, until the engine is ready, then "Ready" for a moment; "Continue without waiting" still sets it aside. It is shown only when the page is opened on a starting engine, not on a restart while the page is open
- Small-card mode: the LoRA panel no longer shows the "INT8 quantization" switch nor "turn it off to load a LoRA" (the engine does not quantize there, whatever its start-up form said); `GET /api/lora/quantization-status` answers `false` with `small_gpu: true` without asking the engine, and `POST /api/lora/toggle-quantization` answers `409` (`small_gpu`)
- `launch-ace-step.sh` finds the Studio from its own location (following a symbolic link) instead of a path written for one user
- `npm run lora:verify`: when the candidate list is empty it says why (a previous `--promote` moved the verified ones into `catalog/lora-catalog.json`, which must be committed), and `--promote` reminds to commit both files
- LoRA catalog: six candidates are prepared in `app/server/catalog/lora-catalog.candidates.json` (Refine Redmond, acoustic guitar, ambient, raspy male vocals, rock/acoustic/electronic instrumentals, Chinese New Year), and `npm run lora:verify` (from `app/server`) installs them from the real Hugging Face with the Studio's own code, checks the checksums and, with `--promote`, moves those that passed into `lora-catalog.json` pinned to the commit and the checksum that were seen. Candidates are not offered in the app until promoted, because the shipped catalog only lists what is pinned
- LoRA in small-card mode (`HW_MODE=stream`): the DiT blocks pass through the card one by one, so no adapter can be applied. The LoRA panel now says so as soon as it opens and greys out "Load" (browsing and installing from the catalog still work), and `POST /api/lora/load` answers `409` with the code `small_gpu` before asking the engine; `GET /api/lora/status` carries `small_gpu`. New text `loraHubSmallGpu` in six languages
- AI covers draw from the lyrics: for a song with lyrics (not an instrumental), the cover prompt now carries the chorus (else the first verse) instead of the description of the sound. Instruments ("solo piano", guitar, chords) are dropped from the caption, which is what turned so many covers into pianos. Section tags, ad-libs, repeated lines and face-drawing words ("baby", "girl"…) are removed from the excerpt. The scenery clause now comes before the caption, so it stays inside the part of the prompt the image model reads. When the language model writes the song, its own cover prompt (made from the lyrics) is still the one used
- The "regenerate cover" window starts from the same prompt, with the song's lyrics
- Small-card stream mode: the activations now stay on the card from one block to the next instead of going back to the processor after every block (32 times per step), and the inputs shared by all the blocks of a step (masks, positions, conditioning) are sent once per step instead of once per block. On an RTX 5060 the statistics line showed that 12 s of the 20 s spent in the blocks for a 179 s track were these transfers. The result is bit for bit the same (the round trip only converted bfloat16 to float32 and back). The timings are read once at the end of the generation instead of after every block, and the `block runs in … s` figure is now the time from the first block to the last one. `ACESTEP_STREAM_ACTIVATIONS=cpu` brings the old round trip back.
- Small-card stream mode: the audio decoding (VAE) tile size now follows the card's free memory once the DiT has been given back (up to 256 latent frames instead of a fixed 96; a 2 GB card keeps 96, and `ACESTEP_STREAM_VAE_CHUNK` still fixes the size). Larger tiles waste less on the overlap between neighbouring tiles. A lack of memory used to send the whole track to the processor, which is very slow; it now retries with tiles half the size, down to 96, and only then falls back to the engine's own chain. The log says the tile size, the free memory before and the peak memory used. Neighbouring tiles are cut at other places, so the audio may differ from the old one by rounding only. Checked on the processor with a stand-in decoder; the speed gain is to be measured on a real card.
- Small-card stream mode: the engine's model contexts (VAE, text encoder, DiT) no longer clean the memory around every "load" and "offload". Since the engine runs on the processor there, they move nothing (the log shows a memory change of 0 MB), yet each one ran a garbage collection and a `malloc_trim` on a heap of about 20 GB, about 0.35 s each and ten times per generation. One clean-up is kept per generation, after the DiT. Other modes are unchanged. To be measured on a real card: about 3 s per generation expected.
- Small-card stream mode, bfloat16 compute: the DiT attention no longer uses masks. The regular path gave every layer a full N x N mask (all zeros for the full-attention layers and the cross-attention, a band of 257 tokens for the sliding layers), which forbids the fast kernels and computes the band as a whole table. The card copies of the blocks now use an attention function that needs no mask (`small_gpu_stream_attention.py`): `flash_attn` when it is installed (the window is passed to the kernel), else SDPA without a mask for the full layers and a banded attention made of torch operations for the sliding layers. The DiT's own mask-free branch is used on the processor side, so the masks are not built either. Measured by a probe on an RTX 5060 for a 179 s track: the attention of one block 8.4 ms -> 2.2 ms with `flash_attn` (relative error versus float32 2.2e-3 for every variant, the bfloat16 noise); about 1.6 s per generation expected at 179 s, almost nothing at 30 s where the copy of the weights dominates. Float32 compute (cards of 2 GB), a DiT without the mask-free branch or a missing attention registry keep the previous behaviour. `ACESTEP_STREAM_ATTENTION=off` brings the masks back. The end-to-end figure is still to be measured on the real card.
- Small-card stream mode: the condition encoder is no longer streamed through the card two or three times per generation with the same inputs. The engine calls `prepare_condition` once in `_execute_service_generate_diffusion`, again in `generate_audio`, and a third time for the "non-cover" condition when the cover strength is below 1 (the Studio sends 0.40 by default, even for text to music). Each pass cost about 0.6 s at 30 s. A pass whose arguments are exactly equal (same shapes, types and every value) to an earlier pass of the same generation now returns that pass's result (copies, so nothing is shared); any difference, even one value, computes normally. The saved results are dropped at the end of each generation. The log says `condition encoder: same inputs as an earlier pass of this generation, result reused.` `ACESTEP_STREAM_CONDITION_CACHE=off` brings back every pass. Checked on the processor only: with the real call pattern on a small model the encoder runs once instead of 3 times and the output is bit-identical; the gain on the card is to be measured.
- Small-card stream mode, `ACESTEP_STREAM_RESIDENT=auto`: the memory left free for the activations now follows what was measured. The first generation after the start uses `ACESTEP_STREAM_RESERVE_GB`; at the end of every generation the peak of the activations on the card is measured (`[small_gpu_stream] DiT: the activations peaked at … GB for … tokens.`), and the next generation leaves free that need plus a quarter and 0.3 GB (at least 0.5 GB; a track longer than any measured one scales the longest measure, linearly with the mask-free attention, with the square of the length otherwise, plus a quarter). A short track therefore keeps more blocks on the card than the fixed 1.5 GB allowed, a long one keeps what it needs. If the card still runs out of memory, the configured reserve comes back and the resident blocks are not halved for good any more. `ACESTEP_STREAM_RESERVE_AUTO=off` keeps the fixed reserve. Checked on the processor only; the gain on the card (more resident blocks, less waiting for weights) is to be measured.
- 5Hz LM (0.6B / 1.7B), PyTorch backend: the weights are now read straight in the dtype they run in (`torch_dtype`, `low_cpu_mem_usage=True`). Without it transformers (<4.58) built the model in float32 first, then converted it: about 12 GB of RAM for a moment with the 1.7B (8 GB in float32 + 4 GB converted copy), which on a 32 GB machine already holding the pinned DiT pushed the system into swap and froze it. Now 4 GB.
- Small-card stream mode: loading the DiT again (which the Studio does when another LM is chosen, since that initialises the whole service) now forgets the previous streamed DiT first (`small_gpu_stream.detach()`: both pools, their RAM copies and the condition cache). Before, the pools kept the previous pinned weights reachable, so two DiTs lived in RAM at once (shared memory 13.5 GB then 25 GB on a 31 GB machine), which sent the system into swap and froze it while the 1.7B was loading.
- 5Hz LM (PyTorch backend, `offload_to_cpu`): the processor copy of the weights is now kept while the model runs on the card and put back afterwards, instead of copying the whole model off the card (`model.to("cpu")`). With the 1.7B that was 2.2 s per LM phase (two phases per generation with the thinking mode) and a second 3.4 GB copy in RAM each time (the `AnonPages` swings of 3.6 GB seen in `/proc/meminfo`). The weights are not modified while the LM runs, so the result is identical; the fallback is the former `model.to("cpu")` when the saved copies are not all on the processor.
- Small-card stream mode: the audio decoding now writes one line, `[small_gpu_stream] audio decoding steps: card given back … | weights to the card … | input and cache … | decode … | weights back … | cleanup …`, with the time of each step (and, in brackets, what the DiT release spent collecting garbage and emptying the cache), so that the ≈2.5 s the decoding chain costs after the diffusion can be attributed. The garbage collector is no longer run after every normal decoding step (only after a failure or an out-of-memory retry); `torch.cuda.empty_cache()` still is. In `preprocess_batch`, when the "non-cover" prompt tokens are identical to the prompt tokens (text to music), the prompt embeddings are copied instead of being computed a second time on the processor (≈0.45 s saved per generation).
- Stream mode, reloading the DiT (choosing another LM re-initialises the service): torch's cache of pinned blocks is now handed back to the system before the new weights are read. The old DiT's 13.5 GB of pinned RAM stayed cached (`Shmem` in `/proc/meminfo`) while the new one was read in float32 (about 19 GB of `AnonPages` for the XL model), so a 31 GB machine went through 13 GB of swap and the reload took 52 s instead of 17 s.
- Stream mode, after the VAE decode: the VAE comes back to the processor with the very tensors it left with (no 0.34 s copy), and the DiT release only runs the garbage collector (0.35 s) when something is left on the card. The `audio decoding steps` line tells where the time goes.

## 2026-10-17

### Fixed
- AI cover only showed after a page reload (F5): the server draws it after the audio is done, when the interface had already stopped watching the song. The job status now says `coverPending` while the cover is being made, and the interface refreshes the list on its own when it is saved
### Changed
- AI covers: fewer deformed faces. The model (SDXL Turbo, 512 px) draws faces badly, and the prompt used to invite them: the instrumental hint "no people" added the word "people" to the picture, and the song caption's "female vocals" / "male lead vocal" made it draw a singer. The caption's vocal descriptors are now dropped and every prompt asks for "landscape, still life, abstract shapes" (unless your own brief names a person); the language model is told to describe places, objects, nature or abstract shapes, never a portrait or a crowd
- Covers use 4 steps instead of 3 (a little more detail, still a few seconds)
- The cover process no longer prints dozens of "modules that should be kept in float32" lines per image

## 2026-10-16

### Changed
- Covers are made locally: the Pollinations.ai online service is gone (panel, API key, model list, sidebar indicator, network calls). With the new "AI cover (local)" switch in the Create tab (off by default), the server draws the cover on the GPU once the audio is done, with SDXL Turbo (`scripts/cover_worker.py`, diffusers; about 7 GB downloaded into `models/` on first use, then kept loaded for a few minutes and released). It never runs while an audio generation is queued or running, so the two do not compete for VRAM
- Without a GPU (processor mode), or with the switch off, a song keeps its default gradient cover, as before; the switch says it is unavailable in processor mode. `COVER_AI=off` turns the feature off, `COVER_MODEL` changes the Hugging Face model
- The cover embedded in a freshly generated MP3 is now that same gradient, drawn by the server (PNG, no network), instead of a random photo fetched from picsum.photos
- Cover window (song menu): the prompt is sent to the local model (a seed per click, several tries kept, then "Save as cover"), or you upload an image; without a GPU, only the upload is offered

### Fixed
- AI covers did not start (`cannot import name 'get_cached_repo_tree' from 'huggingface_hub'`): diffusers 0.40 needs two names that huggingface_hub < 1.0 lacks; the cover process now supplies them and loads the SDXL pipeline class directly
- AI cover prompt: the long paragraph the language model writes as caption was cut in the middle of a word ("The arran, inspired by…"); it is now cut at its first clause, after what you typed, and the server cuts at a word

### Removed
- Pollinations.ai: `pollinations.ts`, the Pollinations panel and toggle, the model picker of the cover window, the 35 `pollinations.*` / `coverRegen.*` texts in six languages, the two Pollinations hosts of the content security policy

## 2026-10-15

### Added
- Library: the tabs (all songs, liked, workspaces, playlists, uploads) stay at the top while the list scrolls
- Song list (Create tab): the workspace breadcrumb, the search box and the filters stay at the top while a long list scrolls
- Before / after listening shows the loudness measured for each file (LUFS), so a small gap between them is visible
- Before / after listening: an option (on by default) plays both files at the same volume by turning the louder one down, with the levels measured by the server (`X-Original-LUFS` / `X-Result-LUFS` headers); the files themselves are not changed
- Loudness / mastering window: listen to the original and the processed file with one play button and an Original / Processed switch; switching while it plays keeps the position, so the difference is heard at the exact same moment (plus a shared position bar)
- Mastering in the loudness window (optional, off by default): warmth (soft saturation that adds harmonics on the peaks), harmonics (air), tone, glue compression and stereo width, with five presets (Light, Warm, Bright, Punchy); it runs before the loudness measure so the target is reached on the mastered sound, and a limiter holds the true-peak ceiling
- Trained LoRAs join the LoRA menu on export, with their trigger word, base model, adapter type, rank, epochs and dataset (`lora_output/training_info.json` at launch, `lora_hub.json` on export); an empty export path now picks a name from the dataset and adapter (`<dataset>-lora` / `-lokr`) without reusing an existing one
- LoKr folders (`lokr_weights.safetensors`) are listed in the LoRA menu (`services/lora-available.ts`)
- Dataset tab: the save path follows the dataset name, and the "Preprocess to tensors" path follows the file just saved, loaded, imported or scanned

### Fixed
- Processor mode: the engine's "GPU NOT DETECTED" diagnostic block is no longer printed at startup (it is still shown when a GPU was expected)
- Library: the page title ("Your library") stays at the top with the tabs
- Library tabs (sticky): a little solid space under the line, so the rows passing under it are not cut right against it
- Song list header (sticky): it now sticks to the very top edge; with the padding of the scrolling area songs were still visible above it
- Advanced settings "Duration" slider stops at the same limit as the quick one (it was fixed at 10 minutes, so it showed a longer song than the engine accepts); `ffprobe` gets 30 s instead of 10 s on first run
- Duration slider: the longest song now comes from the engine (up to 10 minutes on a card with enough memory) instead of a fixed 240 s: the interface asked `/api/generate/limits`, a route the server never had
- LoKr training: the rank and alpha from the screen were ignored (they became `--rank` / `--alpha`, which only LoRA reads); they now go out as `--lokr-linear-dim` / `--lokr-linear-alpha`
- "Startup timeout ... pipeline still loading" no longer prints minutes after the fact when the engine was ready, stopped for a training or had exited

## 2026-10-14

### Added
- LoRA training starts from VRAM presets (8, 12, 16, 24 GB, quick test, high quality — ACE-Step's own values) plus four more `train.py` options
- After a training the server restarts the engine itself (it is stopped to free the VRAM); the Train tab shows a note while it comes back
- Export copies the adapter files on disk, so it no longer needs the engine
- Clear messages when the engine is down ("Connection errored out" is gone) and when a dataset file does not exist
- `run.bat` rebuilds the interface when the repository version changes

### Fixed
- Dataset audio picker lost files picked in a row (a live `FileList` was read after the input was reset)
- Health check: a busy engine (language-model decoding blocks its event loop for tens of seconds, minutes on a CPU) is no longer killed as a "zombie"; tolerated silence is 120 s, or `ACESTEP_GENERATION_TIMEOUT`
- LoRA preprocessing goes through the running engine instead of a second `python.exe` (Smart App Control refused it with `spawn UNKNOWN`; a second model also did not fit in 8 GB), and `silence_latent` is moved to the masks' device
- Model menu: "downloaded" only when the folder holds weights
- Windows: `download_model.bat` removed

## 2026-10-13

### Added
- Windows picks the default model from the VRAM (`hardware_profile.env`), as Linux does
- `run.bat` waits for Smart App Control refusals to end (`sac_pending.txt`)

### Fixed
- LoRA preprocessing passes `--config` / `--offload` / `--quantization` and shows its error

## 2026-10-12

### Added
- Windows: Demucs environment (stem separation) and MIDI / Demucs wiring
- MP3 export through `soundfile` (libsndfile): `ffmpeg.exe` is no longer required

### Fixed
- `install.bat`: Smart App Control identified as the cause of intermittent refusals; PyTorch / torchaudio import and the MP3 check are retried

## 2026-10-09 to 2026-10-11

### Changed
- Windows has a single installer, `install.bat`, like `install.sh`; `install-blackwell-native.bat` removed
- FFmpeg installed as the shared build (DLLs) for MP3 export, with a real encoding check; DLL copy made reliable and verified
- `install.bat` checks the Python interpreter before any download and `Python.h` correctly

### Fixed
- `pytorch_wavelets` patched without importing it (setuptools >= 82)

## 2026-10-07 to 2026-10-08

### Added
- LoRA Hub: install a LoRA from a Hugging Face link, read the author's `<weights>.metadata.json`, a catalogue with compatibility checks and pinned versions, shown in the LoRA panel (70 texts in six languages); an installed LoRA can be loaded and a refused load no longer looks successful
- A language model missing from disk can be downloaded then loaded from the interface; a model downloaded after the engine started can be loaded; download or switch failures are visible
- 2B models are back in the menu, with a VRAM filter and a "Show more" link

### Fixed
- Hard-coded French texts and missing translation keys (hundreds of keys, six languages) with a test that forbids their return; server messages are in English
- React types installed: the interface type check is real (all remaining errors fixed)
- The "Your name" field no longer triggers browser autofill

## 2026-10-04 to 2026-10-06

### Added
- Server-side stem separation (Demucs, 6 stems, isolated venv), synchronised playback and waveform, editor opening
- MIDI piano roll with synthesizer playback from the stems; loudness (LUFS) normalisation per platform
- First-launch screen, with the browser opened as soon as the server listens; engine download events and tracking exposed by `/api/pipeline/status`
- Generated fallback covers (16 styles); CPU mode: adapted generation timeout and accurate banner
- On-demand downloader for the 2B DiT and 1.7B LM

### Changed
- Hardware profile tier follows PyTorch's measurement, as ACE-Step does
- Frontend: React 19.3, Vite 8, plugin-react 6, Vitest 5, lucide-react 1.x; server: multer 2.4, body-parser 1.20.8
- `run.sh` rebuilds the interface when it changed

### Fixed
- Pascal cards: quantised `w8a8_dynamic` weights moved to the GPU
- Installer reads the CUDA version from recent drivers' `nvidia-smi` header

## 2026-08-28 to 2026-09-19

### Added
- Full Windows support (uv installer), AMD (ROCm) / Intel (XPU) detection with official redirection, direct microphone recording in the create panel
- LoRA with quantisation: INT8 switch from the interface (`ACESTEP_QUANTIZATION`), safe model / quantisation switching, dropdown, automatic renaming
- Tailwind built in (no CDN, works offline); fallback covers generated locally; playlist / workspace creation dialog
- Experimental native Blackwell installer and torch 2.11.0 (standard stays on 2.10.0); `HF_XET_HIGH_PERFORMANCE` in the scripts

### Fixed
- DCW: no more distorted sound on non-turbo (base / sft) models
- `playlists.kind` is finally reliable; pure CPU path with pinned versions

## 2026-08-27

### Added
- Public GitHub repository — first release of this fork under `Sion971/ace-step-studio`
- `nvcc` version check in `install.sh` before attempting a `flash-attn` build — checks compute capability and compiler version together, skips cleanly to SDPA when incompatible instead of a doomed multi-hour build

### Fixed
- `flash-attn` on Blackwell (RTX 50-series, compute capability 12.0) — three compounding causes, found one at a time across three full rebuilds: wrong env var (`TORCH_CUDA_ARCH_LIST` is never read by `flash-attn`'s own `setup.py`; the correct variable is `FLASH_ATTN_CUDA_ARCHS`), wrong value format (expects an integer `"120"`, not the decimal `"12.0"` `nvidia-smi` reports), and finally the real blocker — system `nvcc` at CUDA 12.0 predates `compute_120` support entirely. Confirmed via `cuobjdump --list-elf` inspection of the compiled `.so`, not import success alone — the module imports fine even when compiled for the wrong architecture, failing only at the first real kernel call with `CUDA error: no kernel image is available for execution on the device`.

### Changed
- Attribution across `SettingsModal.tsx`, `NewsPage.tsx`, `README.md`, `LICENSE` — full lineage (AmbsdOP → timoncool → this fork) made explicit; links pointing to upstream repos corrected to this fork's own
- `README.md` rewritten to describe this fork's actual Linux-only feature set instead of the generic multi-platform docs it shipped with
- `app/audiomass-editor/src` and `app/server/audio-editor` (~16MB each, byte-identical) collapsed from a manually-maintained duplicate to a symlink

## 2026-08-26

### Added
- AudioMass updated to its multitrack build; custom `?audioUrl=`/`?audioUrls=` patch re-applied to `app.js` to load stems directly from Demucs Web — a single stem via `LoadURL`, or all four together via `RequestLoadPickedFiles` (`LoadURL` alone never creates a new track when none exists yet, a silent no-op rather than an error)
- `POST /api/audio-editor/stage` — stems only ever exist as in-memory buffers client-side; this stages an encoded WAV server-side so the editor, which opens as a separate page, can fetch it by a real URL rather than an unusable `blob:` reference
- `install.sh`: GPU/CUDA selection extended with a real compute-capability check via `nvidia-smi`, gating a conditional `flash-attn` install (previously absent from the script entirely, for every GPU generation)
- `install.sh`: database migration and the isolated `basic-pitch` venv setup folded in as numbered steps, replacing two separate manual scripts
- Vite 6.4.2 → 6.4.3

### Fixed
- `run-migration-kind.mjs` idempotency — previously checked for an existing backup file before checking whether the migration itself was already done, so any automated re-run against an already-migrated database failed outright. Combined with `install.sh`'s `set -e`, this silently aborted the rest of the install without reaching later steps.

## 2026-08-25

### Added
- MIDI conversion via `basic-pitch`, isolated Python 3.11 venv (deadsnakes PPA — `basic-pitch`'s TensorFlow pin ships no Python 3.12 wheel), `/api/midi/convert` route

### Changed
- Workspace membership is now strictly exclusive — adding a song to a workspace removes it from any other first, via `DELETE /api/playlists/remove-song-from-workspaces/:songId`

## 2026-08-24

### Added
- `kind` column on `playlists` (SQLite, `better-sqlite3`) — real separation between `playlist` and `workspace` rows, previously conflated in one table with no distinguishing field
- Virtual "Mon espace de travail" default view, computed by exclusion — no database row of its own

### Fixed
- `PlaylistDetail`'s `createdAt` snake_case mismatch, crashing the Create tab on navigation from a playlist
- Library search crash on non-array `tags`
- Deleted playlist cards remaining clickable, leading to a 404 on open

## 2026-08-18

### Changed
- Video generation rearchitected around server-side frame-by-frame assembly — the client-side `MediaRecorder` approach was the root cause of a long-standing flicker
- `CreatePanel` split further into focused sub-panels

### Fixed
- "Zoom jump" reported on karaoke-lyrics video exports — confirmed via `ffprobe` (5400 frames, consistent 1080×1920 throughout) to be VLC's own resume-playback prompt, not an export defect

## 2026-08-14

### Added
- Linux port — `install.sh` and `run.sh` unified into a single GPU-aware setup
- First LoRA trained end-to-end via a CLI-driven pipeline ("Side-Step" strategy)
- `CreatePanel` cartography: first extraction pass (`LoraPanel`)


## 2026-05-05

### Added
- **OpenRouter LLM provider** — bring-your-own-key alternative to the local LM. Pick any model (Claude, GPT-4o, DeepSeek, Llama 3.x, 200+ supported, **including many free ones — DeepSeek R1 free, Llama 3.3 free, Gemini 2.0 free etc.**), get instant lyrics + caption + BPM/key/duration metadata + a visual `coverPrompt` from a one-line description. Persists model choice across sessions, streams output with a real-time preview. Local LM keeps working in parallel — toggle anytime, both modes coexist.
- **Pollinations.ai auto cover generation** — server-side, parallel with audio render, fire-and-forget. Never blocks the audio pipeline; cover_url is filled via background UPDATE 5–30 s after audio completes. The visual prompt is the LLM-generated `coverPrompt` (or a keyword fallback) — sent to Pollinations as-is, no extra style modifiers. **Anonymous tier is fully free** (no account needed, just slower); optional tokens (`pk_…` / `sk_…` from auth.pollinations.ai) lift to Seed tier (1 req/5 s, no watermark, full model catalogue).
- **Manual cover regeneration modal** — `ImagePlus` button on every owned song row in SongList and in the RightSidebar Main Actions. Lets the user pick any Pollinations image model, write a custom prompt, *Try again* until satisfied, **or upload a custom image from disk** (JPEG/PNG/WEBP, max 10 MB). The picked image replaces both `songs.cover_url` AND the embedded ID3 cover frame inside the MP3, so any external player sees the new picture in downloads.
- **Auto-pipeline ID3 re-embed** — when Pollinations finishes the auto cover, `attachCover` now also reads the source MP3, replaces the embedded ID3 image frame with the new picture, and writes it back. Previously the downloaded MP3 kept the seeded picsum thumbnail forever even though the in-app cover was correct.
- **LLM `coverPrompt` field** in SongDraft schema — the OpenRouter system prompt now also asks for a 1–2 sentence visual album-cover description per song, fed straight into Pollinations as the cover prompt.
- **Detailed pre-flight stages** — the OpenRouter pre-flight call now reports `stageOpenRouterConnecting → stageOpenRouterStreaming → stageOpenRouterFinalizing` driven by stream events, so a stuck card tells you whether the issue is on connect, in mid-stream or in JSON parsing.
- **Cancel + 90 s timeout for OpenRouter pre-flight** — the cancel button on the placeholder card now actually aborts the in-flight OR HTTP request (was previously inert). Cancel-all and Reset-all also abort every pending pre-flight aborter so OR responses can't 'win the race' and spawn audio jobs after the user cancelled. A hard 90-second timeout kills hung requests automatically.
- **Queue refactor** — instant N/10 click counter, instant placeholder card at click time (no more 20-second wait staring at an empty list while LLM pre-flight runs), FIFO drain barrier so bulk clicks chain through pre-flight + audio sequentially.
- **i18n** — 52 new keys × 5 languages (en/ru/zh/ja/ko) for stage labels (incl. 3 OR sub-stages), Pollinations panel, OpenRouter panel, cover-regen modal.

### Fixed
- **`resetGeneration` queue deadlock** — the global Reset-all button cleared `activeJobsRef` but never called `drainQueueWaiters()` or reset `pendingClickCount`, so any pre-flight click parked on `waitForJobsToDrain` would hang forever and the badge stayed stuck.
- **Simple-mode + local LM + Pollinations toggle ON** — Simple-mode `onGenerate` payload didn't include the `pollinations` field, so backend `startCoverGen` was never called → covers silently never generated. Now threaded through both Simple and Custom branches.
- **Auto-pipeline race vs manual cover save** — gate the auto-pipeline `attachCover` UPDATE on `cover_url IS NULL` so a user's manual save during in-flight Pollinations gen is never silently overwritten.
- **Orphan cover file on extension change** — manual `.webp` upload over an existing `/audio/.../{songId}.jpg` left the old file on disk forever. The endpoint now deletes the previous local cover when the extension differs.
- **Cover-jobs Map resurrection** — added a tombstone Set so an in-flight Pollinations Promise resolving after `consumeCoverState` no longer re-inserts the entry (~300 KB Buffer leak per cancel/fail averted).
- **`handleGenerate` auth-bail leak** — if `isAuthenticated/token` flipped false between CreatePanel click and the App.tsx handler, the placeholder card and `pendingClickCount` slot were leaked. Now both are cleaned up before showing the username modal.
- **`clampInt('')` UX** in PollinationsPanel — width/height inputs no longer snap to 256 the moment the user clears the field to retype a different number.

### Changed
- **CSP `connectSrc`** allows `gen.pollinations.ai`, `image.pollinations.ai`, `openrouter.ai`. Browser-direct fetches to OpenRouter and Pollinations work without a server proxy.
- **CSP `imgSrc`** now allows `blob:` so the cover-regen modal preview can render `URL.createObjectURL(blob)` images.
- **Storage abstraction** gained an optional `read(key)` method (Local implements; remote providers like S3 may omit so callers fall back to skipping retag instead of paying a download).
- **Removed the 16 deterministic art-style modifiers** from `cover-jobs.ts` — the LLM-generated `coverPrompt` is already a tailored visual description, appending another fixed style label was clobbering it. The prompt now goes to Pollinations as-is.

## 2026-05-04

### Added
- **DCW (Differential Correction in Wavelet domain)** — CVPR 2026 paper, training-free quality boost on every sampler step. Default ON. New panel in Custom mode: Mode (low/high/double/pix) + Wavelet (haar/db4/sym4/sym8/...) + 2 strength sliders
- **Retake** — variation seed with Variance slider (variance-preserving blend with independent noise draw)
- **Flow-edit** (#1156) — text-edit overlay morphing src toward target prompt/lyrics on text2music + cover + cover-nofsq tasks. Full UI panel in Custom mode: source caption + source lyrics + n_min/n_max range + n_avg stability
- **Repaint "Most Natural" mode** — 4th option in Repaint task (next to Conservative/Balanced/Aggressive). Maps to maximum source preservation (injection_ratio=1.0, crossfade=25 frames + 0.05s). Useful for iterative repaint refinement with minimum drift from source across multiple passes
- **ScragVAE** — alternative community VAE swap via `ACESTEP_VAE_CHECKPOINT` env var
- **MLX DCW** — DCW correction for Apple Silicon path (haar native, other bases via fallback)
- **`use_legacy_cfg_prompt`** A/B toggle for old vs training-aligned LM CFG prompt format

### Fixed
- **`infer_steps` on turbo / xl-turbo** — was silently clamped to 8 steps, now respects UI value (1–20)
- **LM CFG uncond prompt** aligned with training dropout format (#1127, #1128) — better lyrics quality, missing `\n\n` after `</think>` restored
- **MLX DiT static buffers** materialized before worker use on Apple Silicon (#1166)
- **`GenerationParams` None handling** — no longer crashes on `None` numeric fields (#1027)
- **Handler kwargs** no longer silently swallowed on base/turbo/xl-turbo paths
- **Express → Gradio**: `/create_sample` (Gradio) → `/v1/create_sample_from_query` (our HTTP) — Magic Wand now generates real lyrics from description (was always returning `[Instrumental]`)
- **Express → Gradio**: `/format_caption` + `/format_lyrics` (removed) → `/format_input` (single FastAPI endpoint)
- **Express → Gradio**: `/load_random_simple_description` (removed) → `/create_random_sample` (FastAPI)
- **`/auto_label_all` and `/init_service_wrapper`** — restored as named Gradio endpoints (was lost to `/lambda_N` after lambda wrapping)
- **`api_routes._get_project_root`** — fixed walking 5 levels up instead of 3 (was returning `acestep/ui` instead of project root, breaking random sample examples)
- **`unhandledRejection` global handler** in Express — `@gradio/client` no longer crashes Node when stream closes after error

### Changed
- **Synced with upstream ACE-Step v0.1.7** + post-release fixes (May 1, 2026) — 72 upstream commits merged across 148 files
- **`scheduler_type`** propagated end-to-end through wiring → batch_management → progress → GenerationParams → inference → handler → service_generate → model (was disconnected after merge, now fully wired)
- **`pytorch-wavelets >= 1.3.0`** + **`pywavelets >= 1.9.0`** — added to `install.bat` and Pinokio launcher (required for DCW)

## 2026-04-23

### Added
- **Pinokio launcher** — one-click cross-platform install via [Pinokio](https://pinokio.co). Install on Windows / Linux (x64 & aarch64) / macOS (Apple Silicon & Intel) / AMD / CPU without touching `install.bat`. Launcher repo: [timoncool/ACE-Step-Studio-pinokio](https://github.com/timoncool/ACE-Step-Studio-pinokio)
- **MLX native acceleration** on Apple Silicon — uses Apple Metal Performance Shaders directly for LM inference

## 2026-04-17

### Fixed
- **Model submodule downloader** — `download_submodel` reported success when the target directory was empty; now validates that files actually downloaded

## 2026-04-14

### Added
- **`run-no-lm.bat`** — start without LM for more VRAM (cover/repaint/text2music work, no thinking/enhance/auto-lyrics)
- **Sidebar shows "LM off"** when no LM loaded instead of hiding the line
- **Bottom player play button** works without clicking a song first — falls back to selected song
- **Lyrics textarea collapses** when instrumental mode is on

### Changed
- **Gradio args refactored to named parameters** — no more positional array counting, impossible to shift params
- **Default LM model** changed to 0.6B with PT backend everywhere (gpu_config, llm_inference, api_routes, Express)
- **Quick Settings** (Duration, BPM, Key, Time Signature, Variations) now visible in both Simple and Custom modes
- **Auto-title** picks first line from Chorus/Hook instead of first line of lyrics; max 2 phrases, cut at sentence boundary
- **Song DB records** now store actual server model state, not frontend params

### Fixed
- **LRC not showing after reload** — liked songs overwrote my songs in Map, losing lrcContent; mapSong now falls back to snake_case `lrc_content`
- **LRC missing in song details / video studio** — `getSong` and `getFullSong` didn't map `lrc_content` → `lrcContent`
- **LM backend dropdown** always showed PT — health endpoint read wrong attribute (`llm_handler.backend` → `llm_handler.llm_backend`)
- **LM backend not passed to /v1/init** — PT/vLLM selection was ignored, always loaded vLLM
- **vLLM not freed on unload** — `unload()` called `reset()` instead of `exit()`, CUDA graphs and KV cache stayed in VRAM
- **RAM leak on model switch** — old model/vae/text_encoder not deleted before loading new ones; pinned memory not unpinned
- **keyScale select** passed React event object instead of string value (broke DiT metas)
- **timeSignature select** — same bug
- **LM model/backend desync** — dropdowns now sync from server on every health poll (with editing guard)
- **Switch-model log** no longer says "Unloading DiT" when only LM changes
- **Instruction per task type** — cover and repaint now use correct instruction strings
- **gc.collect + empty_cache** after LM unload before loading new model
- **Video render: background image missing** — render re-fetched via proxy instead of using bgImageRef directly
- **Video render: CCTV date/REC overlay missing** — only drawn in preview, now in render too with matching font/size
- **Video render: Chrome "page not responding"** — yield every 30 frames prevents dialog
- **Video render: PayloadTooLargeError** — body-parser limit increased from 10mb to 50mb
- **Cyrillic filenames** in uploaded audio — multer latin1→UTF-8 decode
- **Stale generating songs** blocked real songs with lrcContent in refreshSongsList merge

## 2026-04-13

### Added
- **Tools page** in sidebar (between Search and Training) with two utilities:
  - **BF16 Converter** — convert safetensors from FP32/FP16 to BFloat16 (~50% size reduction)
  - **Model Merger** — merge two ACE-Step models with adjustable alpha blending
- `reinstall.bat` — clean reinstall preserving models, data, and output
- Sampler mode selection (Euler / Heun) in generation settings
- Changelog tab on News page (reads from CHANGELOG.md)

### Changed
- Training page redesigned from single-column to responsive 2-column grid layout
- `update.bat` now properly updates all Python dependencies (not just ace-step)

### Fixed
- TypeScript samplerMode type narrowing error
- `reinstall.bat` warns user to close app instead of killing all node processes
- `update.bat` checks node exists before running npm steps

## 2026-04-12

### Added
- **Video Studio** with full WYSIWYG editor:
  - Resolution selector + lyrics overlay with styling
  - WYSIWYG drag for ALL elements (visualizer, lyrics, text layers)
  - Selection frame (pink dashed border) on hover/drag
  - Full playback controls — timeline seekbar + volume slider
  - Visualizer scale slider + scroll-to-resize
  - 3 lyrics styles — Lines, Scroll (marquee), Karaoke (progressive fill)
  - Lyrics color settings — text color, bg color/opacity, highlight color
  - Lyrics timing offset slider (-3s to +3s) for sync
  - Default aspect ratio 1:1 (square), default lyrics style Karaoke
  - Local FFmpeg — no CDN dependency for video rendering
  - Server-side FFmpeg encoding with GPU acceleration (NVENC)
  - Chunked video encoding — frames sent in batches of 50
- **LRC toggle** (ON/OFF) under vocal language section (Simple + Custom modes)
- **Audio blocks** split into independent Reference + Cover slots
- Waveform visualization on Reference and Cover audio players
- Drag region selection on waveform for Repaint mode
- Hints under Cover/Repaint sliders explaining what they do
- Cover strength % and task type display in Sources section
- Repaint strength + region display in Sources section
- Separate AI buttons for lyrics — Generate (Wand2) + Enhance (Sparkles)
- Clear VRAM error message shown as red toast (8s duration)
- XL Merge SFT+Turbo community model (by jeankassio) with metadata and download
- Guidance range unlocked 0-20 for all models
- Triton, Python headers, Flash Attention added to `install.bat`
- Multilingual news page with links support
- Training page with Coming Soon placeholder

### Changed
- Default audio cover strength from 100% to 50%

### Fixed
- Persist BPM/Key/Duration/TimeSignature across generations
- Don't overwrite manual BPM/Key/Duration from AI suggestions
- Null safety for BPM/Key/Duration loaded from settings
- Sync LM settings only on first connect + after model switch
- Job status set to failed on queue processing error
- nano-vllm engine cleanup — atexit.unregister for proper GC
- LLM unload — free KV cache CUDA memory properly
- Skip DiT reload when only LM model changes
- VRAM management: unload LM before loading new DiT
- Flash Attention made optional with wheel dependency
- Model hot-swap: correct LLM init args, health check
- Force int8 quantization for FP32 XL models
- Cover/repaint mode — audio file handling for Gradio
- Isolate simple/custom mode params, fix TypeScript errors
- Audio cover strength slider step from 5% to 1%
- Detect incomplete model downloads and re-download automatically
- Merge model detection and download flow
- Lyrics overlay sync — used audio time instead of Date.now()
- Karaoke progress capped at 5s per line, hidden after fully sung
- Video export lyrics sync + smooth audio analysis
- npm audit — 0 vulnerabilities
- `install.bat` — hatchling, nano-vllm, deps ordering, FFmpeg, server deps, vite build

## 2026-04-11

### Added
- **ACE-Step 1.5 XL Studio** — portable AI music generation app (initial release)
- **Web UI**: Create, Library, Search, Training (placeholder), News pages
- **Simple and Custom** generation modes
- **Single terminal mode** — Express manages Python pipeline + serves frontend
- **Model hot-swap** via /v1/init Gradio API route
- **Video Studio** — resolution selector + lyrics overlay (early version)
- Audio upload in Simple mode with inline Cover/Repaint controls
- LM model selector (4B/1B) with auto-download
- vLLM backend selector with persistence
- Generation queue with concurrent job tracking
- Real-time generation progress via Gradio submit events
- Persist generation settings in database
- Multi-language support (EN, RU, ZH, JA, KO) — all strings i18n'd
- System monitoring widget (GPU/VRAM/RAM/CPU temp)
- Backend connection state indicator (backend off vs Gradio starting)
- Portable installation (embedded Python 3.12 + Node.js 22)
- Song library with playlists, likes, and search
- Right sidebar with song details — BPM/Key/Duration/Model display
- Reuse restores ALL generation params including seed/BPM/key
- Generation time (stopwatch icon) next to model badge
- Dark/light theme toggle
- User authentication system
- Resizable panels for create/songlist/details layout
- Embed ID3 tags in generated MP3 files
- Auto LRC generation and store timestamped lyrics
- Download LRC button in song details
- Generate lyrics from style when lyrics field is empty
- Undo buttons for lyrics and style fields
- Vocal/instrumental toggle switch
- Default model: `acestep-v15-xl-turbo-bf16`
- Auto-find free port if 3001 is busy (tries up to +10)
- `install.bat` — one-click setup with GPU selection (Pascal to Blackwell)
- `update.bat` — pull and rebuild
- `download_model.bat` — model downloader via huggingface-cli
- `run.bat` / `run-dev.bat` — production and development launchers

### Fixed
- Stabilize switch-model — retry port kill, wait until free
- Simple mode param isolation from Custom mode
- Inference steps clamped to model max
- Crash when sample.caption is not a string
- Resolve PYTHON_PATH to absolute path
- Prevent polling from overriding model selection during switch
- Block Simple mode generation when LLM is unavailable
- Prevent settings reset on generation
- Non-blocking connection banner instead of fullscreen spinner
